use crate::models::{BrowserWindowStatus, CapturedPage};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

pub const BROWSER_LABEL: &str = "rp-browser";

/// Open (or focus & navigate) the isolated companion WKWebView window.
/// This window is intentionally NOT listed in capabilities/default.json so remote websites
/// have zero access to privileged Tauri IPC, while retaining persistent login cookies/sessions.
pub fn open_or_navigate_browser(app: &AppHandle, raw_url: &str) -> Result<BrowserWindowStatus, String> {
    let normalized = normalize_url(raw_url)?;
    let parsed: tauri::Url = normalized
        .parse()
        .map_err(|e| format!("无效的 URL：{e}"))?;

    if let Some(win) = app.get_webview_window(BROWSER_LABEL) {
        let _ = win.navigate(parsed);
        let _ = win.show();
        let _ = win.set_focus();
        let title = win.title().unwrap_or_default();
        return Ok(BrowserWindowStatus {
            open: true,
            url: normalized,
            title,
        });
    }

    let win = WebviewWindowBuilder::new(app, BROWSER_LABEL, WebviewUrl::External(parsed))
        .title("research-pal · 内置浏览器（登录后回主窗口点「收录此页」）")
        .inner_size(1080.0, 760.0)
        .min_inner_size(640.0, 480.0)
        .center()
        .build()
        .map_err(|e| format!("打开内置浏览器失败：{e}"))?;

    let _ = win.set_focus();
    Ok(BrowserWindowStatus {
        open: true,
        url: normalized,
        title: String::new(),
    })
}

pub fn close_browser(app: &AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(BROWSER_LABEL) {
        win.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn get_browser_status(app: &AppHandle) -> BrowserWindowStatus {
    if let Some(win) = app.get_webview_window(BROWSER_LABEL) {
        let url = win.url().map(|u| u.to_string()).unwrap_or_default();
        let title = win.title().unwrap_or_default();
        BrowserWindowStatus {
            open: true,
            url,
            title,
        }
    } else {
        BrowserWindowStatus {
            open: false,
            url: String::new(),
            title: String::new(),
        }
    }
}

pub fn browser_nav_action(app: &AppHandle, action: &str) -> Result<BrowserWindowStatus, String> {
    let win = app
        .get_webview_window(BROWSER_LABEL)
        .ok_or("内置浏览窗口未打开")?;
    let js = match action {
        "back" => "window.history.back();",
        "forward" => "window.history.forward();",
        "reload" => "window.location.reload();",
        _ => return Err(format!("未知导航动作：{action}")),
    };
    win.eval(js).map_err(|e| e.to_string())?;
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
        .get_webview_window(BROWSER_LABEL)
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
