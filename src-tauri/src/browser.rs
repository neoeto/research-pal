use crate::models::{BrowserWindowStatus, CapturedPage};
use std::sync::Mutex;
use tauri::{
    webview::WebviewBuilder, window::WindowBuilder, AppHandle, Emitter, LogicalPosition,
    LogicalSize, Manager, Rect, WebviewUrl, WindowEvent,
};

pub const BROWSER_LABEL: &str = "rp-browser";
const DETACHED_LABEL: &str = "rp-browser-window";

#[derive(Default)]
pub struct BrowserState {
    title: Mutex<String>,
}

fn emit_status(app: &AppHandle) {
    let _ = app.emit_to("main", "browser-status-changed", get_browser_status(app));
}

/// The same isolated webview is used in both the drawer and the detached window.
/// Capabilities target trusted webview labels, never the containing window.
pub fn open_or_navigate_browser(
    app: &AppHandle,
    raw_url: Option<&str>,
) -> Result<BrowserWindowStatus, String> {
    let url = raw_url.map(normalize_url).transpose()?;
    if let Some(view) = app.get_webview(BROWSER_LABEL) {
        if let Some(url) = url {
            view.navigate(url.parse().map_err(|e| format!("无效的 URL：{e}"))?)
                .map_err(|e| e.to_string())?;
        }
        view.window().show().map_err(|e| e.to_string())?;
        view.window().set_focus().map_err(|e| e.to_string())?;
        emit_status(app);
        return Ok(get_browser_status(app));
    }

    let url = url.unwrap_or_else(|| "https://www.bing.com".into());
    let parsed = url.parse().map_err(|e| format!("无效的 URL：{e}"))?;
    let main = app.get_window("main").ok_or("主窗口不可用")?;
    let size = main
        .inner_size()
        .map_err(|e| e.to_string())?
        .to_logical::<f64>(main.scale_factor().map_err(|e| e.to_string())?);
    *app.state::<BrowserState>().title.lock().unwrap() = String::new();
    let view = main
        .add_child(
            WebviewBuilder::new(BROWSER_LABEL, WebviewUrl::External(parsed))
                .on_document_title_changed(|view, title| {
                    let app = view.app_handle();
                    *app.state::<BrowserState>().title.lock().unwrap() = title.clone();
                    if view.window().label() == DETACHED_LABEL {
                        let _ = view.window().set_title(&format!("{title} · ResearchPal"));
                    }
                }),
            LogicalPosition::new(size.width / 2.0, 124.0),
            LogicalSize::new(size.width / 2.0, (size.height - 124.0).max(1.0)),
        )
        .map_err(|e| format!("打开内置浏览器失败：{e}"))?;
    // React reveals it once the drawer has finished sliding into place.
    view.hide().map_err(|e| e.to_string())?;
    main.show().map_err(|e| e.to_string())?;
    main.set_focus().map_err(|e| e.to_string())?;
    emit_status(app);
    Ok(get_browser_status(app))
}

pub fn detach_browser(app: &AppHandle) -> Result<BrowserWindowStatus, String> {
    let view = app.get_webview(BROWSER_LABEL).ok_or("内置浏览器未打开")?;
    if view.window().label() == DETACHED_LABEL {
        view.window().set_focus().map_err(|e| e.to_string())?;
        return Ok(get_browser_status(app));
    }
    let win = WindowBuilder::new(app, DETACHED_LABEL)
        .title("ResearchPal · 内置浏览器（回主窗口可收录此页）")
        .inner_size(1080.0, 760.0)
        .min_inner_size(480.0, 360.0)
        .visible(false)
        .center()
        .build()
        .map_err(|e| format!("创建独立窗口失败：{e}"))?;
    if let Err(e) = view.reparent(&win) {
        let _ = win.destroy();
        return Err(format!("弹出浏览器失败：{e}"));
    }
    // Fit to the actual client area instead of retaining the drawer's size ratio.
    view.set_auto_resize(false).map_err(|e| e.to_string())?;
    let handle = app.clone();
    win.on_window_event(move |event| {
        if matches!(
            event,
            WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }
        ) {
            if let Some(view) = handle.get_webview(BROWSER_LABEL) {
                if view.window().label() == DETACHED_LABEL {
                    let _ = fit_detached_browser(&view);
                }
            }
        }
    });
    view.show().map_err(|e| e.to_string())?;
    win.show().map_err(|e| e.to_string())?;
    fit_detached_browser(&view)?;
    win.set_focus().map_err(|e| e.to_string())?;
    emit_status(app);
    Ok(get_browser_status(app))
}

#[cfg(target_os = "macos")]
fn fit_detached_browser(view: &tauri::Webview) -> Result<(), String> {
    use objc2::{msg_send, runtime::AnyObject};
    use objc2_foundation::NSRect;

    // Tauri's macOS runtime can report the reparented webview frame as the
    // window's inner size. Read its real native parent instead, in AppKit points.
    view.with_webview(|native| unsafe {
        let webview: *mut AnyObject = native.inner().cast();
        let parent: *mut AnyObject = msg_send![webview, superview];
        if parent.is_null() {
            return;
        }
        let bounds: NSRect = msg_send![parent, bounds];
        let _: () = msg_send![webview, setFrame: bounds];
        // NSViewWidthSizable | NSViewHeightSizable, replacing the drawer's
        // fixed-size autoresizing mask so live native resizing also fills it.
        let mask: usize = (1 << 1) | (1 << 4);
        let _: () = msg_send![webview, setAutoresizingMask: mask];
    })
    .map_err(|e| format!("调整浏览器内容区域失败：{e}"))
}

#[cfg(not(target_os = "macos"))]
fn fit_detached_browser(view: &tauri::Webview) -> Result<(), String> {
    let window = view.window();
    view.set_bounds(detached_browser_bounds(
        window.inner_size().map_err(|e| e.to_string())?,
        window.scale_factor().map_err(|e| e.to_string())?,
    ))
    .map_err(|e| e.to_string())
}

#[cfg(any(not(target_os = "macos"), test))]
fn detached_browser_bounds(size: tauri::PhysicalSize<u32>, scale_factor: f64) -> Rect {
    Rect {
        position: LogicalPosition::new(0.0, 0.0).into(),
        size: size.to_logical::<f64>(scale_factor).into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detached_browser_fills_client_area_at_each_display_scale() {
        for scale in [1.0, 1.5, 2.0] {
            for (width, height) in [(1080, 760), (800, 600)] {
                let physical = LogicalSize::new(width, height).to_physical::<u32>(scale);
                let bounds = detached_browser_bounds(physical, scale);
                // Logical bounds remain stable even if the native window's scale
                // changes between measuring the client area and applying them.
                assert!(matches!(bounds.size, tauri::Size::Logical(_)));
                assert_eq!(
                    bounds.size.to_logical::<f64>(scale),
                    LogicalSize::new(width as f64, height as f64)
                );
                assert_eq!(
                    bounds.position.to_logical::<f64>(scale),
                    LogicalPosition::new(0.0, 0.0)
                );
            }
        }
    }
}

pub fn set_browser_bounds(
    app: &AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
) -> Result<(), String> {
    let Some(view) = app.get_webview(BROWSER_LABEL) else {
        return Ok(());
    };
    // Ignore late layout updates after the webview has moved to its own window.
    if view.window().label() != "main" {
        return Ok(());
    }
    if !visible {
        return view.hide().map_err(|e| e.to_string());
    }
    if ![x, y, width, height].iter().all(|n| n.is_finite())
        || x < 0.0
        || y < 0.0
        || width < 1.0
        || height < 1.0
    {
        return Err("浏览器面板尺寸无效".into());
    }
    view.set_bounds(Rect {
        position: LogicalPosition::new(x, y).into(),
        size: LogicalSize::new(width, height).into(),
    })
    .map_err(|e| e.to_string())?;
    view.show().map_err(|e| e.to_string())
}

pub fn close_browser(app: &AppHandle) -> Result<(), String> {
    if let Some(view) = app.get_webview(BROWSER_LABEL) {
        if view.window().label() == DETACHED_LABEL {
            view.window().destroy().map_err(|e| e.to_string())?;
        } else {
            view.close().map_err(|e| e.to_string())?;
        }
    }
    emit_status(app);
    Ok(())
}

pub fn get_browser_status(app: &AppHandle) -> BrowserWindowStatus {
    if let Some(view) = app.get_webview(BROWSER_LABEL) {
        BrowserWindowStatus {
            open: true,
            detached: view.window().label() == DETACHED_LABEL,
            url: view.url().map(|u| u.to_string()).unwrap_or_default(),
            title: app.state::<BrowserState>().title.lock().unwrap().clone(),
        }
    } else {
        BrowserWindowStatus {
            open: false,
            detached: false,
            url: String::new(),
            title: String::new(),
        }
    }
}

pub fn browser_nav_action(app: &AppHandle, action: &str) -> Result<BrowserWindowStatus, String> {
    let view = app.get_webview(BROWSER_LABEL).ok_or("内置浏览器未打开")?;
    let js = match action {
        "back" => "window.history.back();",
        "forward" => "window.history.forward();",
        "reload" => "window.location.reload();",
        _ => return Err(format!("未知导航动作：{action}")),
    };
    view.eval(js).map_err(|e| e.to_string())?;
    Ok(get_browser_status(app))
}

fn normalize_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok("https://www.google.com".to_string());
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        Ok(trimmed.to_string())
    } else {
        Ok(format!("https://{trimmed}"))
    }
}

/// Capture rendered DOM snapshot directly from the macOS WKWebView via native
/// `evaluateJavaScript:completionHandler:` — bypasses page CSP completely and exposes zero IPC.
#[cfg(target_os = "macos")]
pub async fn capture_current_page(app: &AppHandle) -> Result<CapturedPage, String> {
    use block2::RcBlock;
    use objc2::msg_send;
    use objc2::runtime::AnyObject;
    use objc2_foundation::{NSError, NSString};
    use std::ffi::CStr;
    use tokio::sync::oneshot;

    let win = app
        .get_webview(BROWSER_LABEL)
        .ok_or("请先打开内置浏览窗口并加载目标网页")?;

    let (tx, rx) = oneshot::channel::<Result<String, String>>();
    let tx_cell = std::sync::Arc::new(std::sync::Mutex::new(Some(tx)));

    let js_script = r#"
        (function() {
            return JSON.stringify({
                url: window.location.href || "",
                title: document.title || "",
                html: document.documentElement ? document.documentElement.outerHTML : "",
                text: document.body ? document.body.innerText : ""
            });
        })()
    "#;

    let tx_for_cb = tx_cell.clone();
    win.with_webview(move |webview| unsafe {
        let wk: *mut AnyObject = webview.inner().cast();
        if wk.is_null() {
            if let Some(sender) = tx_for_cb.lock().unwrap().take() {
                let _ = sender.send(Err("WKWebView 实例不可用".to_string()));
            }
            return;
        }
        let ns_js = NSString::from_str(js_script);
        let tx_inner = tx_for_cb.clone();
        let block = RcBlock::new(move |result: *mut AnyObject, error: *mut NSError| {
            let mut guard = tx_inner.lock().unwrap();
            let Some(sender) = guard.take() else { return };

            if !error.is_null() {
                let desc = (*error).localizedDescription();
                let _ = sender.send(Err(format!("读取页面失败: {desc}")));
                return;
            }
            if result.is_null() {
                let _ = sender.send(Err("页面内容为空".to_string()));
                return;
            }
            let c_str: *const std::os::raw::c_char = msg_send![result, UTF8String];
            if c_str.is_null() {
                let _ = sender.send(Err("无法转换页面快照为 UTF-8".to_string()));
                return;
            }
            let json_str = CStr::from_ptr(c_str).to_string_lossy().into_owned();
            let _ = sender.send(Ok(json_str));
        });
        let _: () = msg_send![wk, evaluateJavaScript: &*ns_js, completionHandler: &*block];
    })
    .map_err(|e| format!("调用 WKWebView 失败：{e}"))?;

    let json_str = tokio::time::timeout(std::time::Duration::from_secs(12), rx)
        .await
        .map_err(|_| "读取网页超时，请确认页面已加载完成".to_string())?
        .map_err(|_| "读取网页通道异常关闭".to_string())??;

    let captured: CapturedPage =
        serde_json::from_str(&json_str).map_err(|e| format!("解析网页快照失败：{e}"))?;
    Ok(captured)
}

#[cfg(not(target_os = "macos"))]
pub async fn capture_current_page(_app: &AppHandle) -> Result<CapturedPage, String> {
    Err("当前平台暂未启用原生 WKWebView 捕获".to_string())
}
