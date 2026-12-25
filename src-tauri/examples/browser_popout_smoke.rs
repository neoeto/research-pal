//! Native geometry regression check; opens temporary windows without loading the
//! application or touching its research library. Run with a desktop session:
//! cargo run --manifest-path src-tauri/Cargo.toml --example browser_popout_smoke

#[allow(dead_code)]
#[path = "../src/browser.rs"]
mod browser;
#[allow(dead_code)]
#[path = "../src/models.rs"]
mod models;

use std::io::{Read, Write};
use std::time::Duration;
use tauri::{LogicalSize, Manager, WebviewUrl, WebviewWindowBuilder};

fn serve_test_page() -> String {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let mut request = [0; 2048];
            let _ = stream.read(&mut request);
            let body = r#"<!doctype html><html><body style="margin:0;background:#2687cc">
                <script>
                window.smokeToken = Math.random().toString(36);
                function report() { document.title = JSON.stringify({width:innerWidth,height:innerHeight,token:smokeToken}); }
                addEventListener('resize', report); setInterval(report, 100); report();
                </script>Native browser sizing check</body></html>"#;
            let response = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body);
            let _ = stream.write_all(response.as_bytes());
        }
    });
    url
}

#[cfg(target_os = "macos")]
async fn actual_client_size(app: &tauri::AppHandle) -> Result<LogicalSize<f64>, String> {
    use objc2::{msg_send, runtime::AnyObject};
    use objc2_foundation::NSRect;
    let view = app
        .get_webview(browser::BROWSER_LABEL)
        .ok_or("missing browser")?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    view.with_webview(move |native| unsafe {
        let webview: *mut AnyObject = native.inner().cast();
        // WKWebView excludes the titlebar's safe area from innerHeight, even
        // when its native frame extends through the whole content view.
        let window: *mut AnyObject = msg_send![webview, window];
        let rect: NSRect = msg_send![window, contentLayoutRect];
        let _ = tx.send(LogicalSize::new(rect.size.width, rect.size.height));
    })
    .map_err(|e| e.to_string())?;
    rx.await.map_err(|e| e.to_string())
}

#[cfg(not(target_os = "macos"))]
async fn actual_client_size(app: &tauri::AppHandle) -> Result<LogicalSize<f64>, String> {
    let window = app
        .get_window("rp-browser-window")
        .ok_or("missing detached window")?;
    Ok(window
        .inner_size()
        .map_err(|e| e.to_string())?
        .to_logical(window.scale_factor().map_err(|e| e.to_string())?))
}

async fn check_viewport(
    app: &tauri::AppHandle,
    label: &str,
    target_width: f64,
) -> Result<String, String> {
    let win = app
        .get_window("rp-browser-window")
        .ok_or("missing detached window")?;
    for _ in 0..40 {
        let scale = win.scale_factor().map_err(|e| e.to_string())?;
        let expected = actual_client_size(app).await?;
        let title = browser::get_browser_status(app).title;
        if let Ok(page) = serde_json::from_str::<serde_json::Value>(&title) {
            let width = page["width"].as_f64().unwrap_or_default();
            let height = page["height"].as_f64().unwrap_or_default();
            if (width - expected.width).abs() <= 1.0
                && (height - expected.height).abs() <= 1.0
                && (width - target_width).abs() <= 1.0
            {
                println!(
                    "{label}: viewport={width}x{height}, client={}x{}, scale={scale}",
                    expected.width, expected.height
                );
                return Ok(page["token"].as_str().unwrap_or_default().to_string());
            }
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    Err(format!(
        "{label}: page did not fill the client area; {}",
        browser::get_browser_status(app).title
    ))
}

async fn run_checks(app: tauri::AppHandle, url: String) -> Result<(), String> {
    browser::open_or_navigate_browser(&app, Some(&url))?;
    browser::set_browser_bounds(&app, 670.0, 124.0, 669.0, 736.0, true)?;
    let mut original_token = None;
    for _ in 0..50 {
        if let Ok(page) =
            serde_json::from_str::<serde_json::Value>(&browser::get_browser_status(&app).title)
        {
            if page["width"].as_u64() == Some(669) {
                original_token = page["token"].as_str().map(str::to_string);
                break;
            }
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let original_token = original_token.ok_or("embedded page did not load at drawer width")?;
    browser::detach_browser(&app)?;
    let token = check_viewport(&app, "initial popout", 1080.0).await?;
    if token != original_token {
        return Err("page state was lost during popout".into());
    }
    let win = app
        .get_window("rp-browser-window")
        .ok_or("missing detached window")?;
    win.set_size(LogicalSize::new(800.0, 600.0))
        .map_err(|e| e.to_string())?;
    tokio::time::sleep(Duration::from_millis(250)).await;
    check_viewport(&app, "resize smaller", 800.0).await?;
    win.set_size(LogicalSize::new(1200.0, 800.0))
        .map_err(|e| e.to_string())?;
    tokio::time::sleep(Duration::from_millis(250)).await;
    check_viewport(&app, "resize larger", 1200.0).await?;
    println!("PASS: native popout, resize and in-memory page state");
    Ok(())
}

fn main() {
    let url = serve_test_page();
    let mut context = tauri::generate_context!();
    context.config_mut().app.windows.clear();
    tauri::Builder::default()
        .manage(browser::BrowserState::default())
        .setup(move |app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.parse()?))
                .title("Browser regression check")
                .inner_size(1340.0, 860.0)
                .build()?;
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let result = run_checks(handle.clone(), url).await;
                if let Err(error) = &result {
                    eprintln!("FAIL: {error}");
                }
                handle.exit(if result.is_ok() { 0 } else { 1 });
            });
            Ok(())
        })
        .run(context)
        .expect("native regression check failed to start");
}
