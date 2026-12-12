use serde_json::{json, Value};
use tauri::{
    webview::NewWindowResponse, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tokio::sync::mpsc;

fn local(raw: &str) -> Result<Url, ()> {
    let url = Url::parse(raw).map_err(|_| ())?;
    if url.as_str() != raw
        || url.scheme() != "http"
        || url.host_str() != Some("127.0.0.1")
        || url.port().unwrap_or(0) < 1024
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(());
    }
    Ok(url)
}

fn open(main: &WebviewWindow, label: &str, url: Url) -> Result<(), ()> {
    let origin = url.origin();
    if let Some(view) = main.get_webview_window(label) {
        if view.url().map_err(|_| ())?.origin() != origin {
            return Err(());
        }
        view.navigate(url).map_err(|_| ())?;
        return view.set_focus().map_err(|_| ());
    }
    WebviewWindowBuilder::new(main, label, WebviewUrl::External(url.clone()))
        .title(format!(
            "Harness Studio · {}",
            url.origin().ascii_serialization()
        ))
        .incognito(true)
        .on_navigation(move |next| {
            next.origin() == origin && next.username().is_empty() && next.password().is_none()
        })
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .build()
        .map_err(|_| ())?;
    Ok(())
}
#[tauri::command]
pub async fn preview_open(window: WebviewWindow, url: String) -> Result<(), String> {
    local(&url)
        .and_then(|url| open(&window, "preview-manual", url))
        .map_err(|_| "PREVIEW_DENIED".into())
}

// This path is only reachable after a native, single-use claim. No script is supplied by a caller.
pub async fn perform(main: &WebviewWindow, card: &Value) -> Result<String, ()> {
    let detail: Value = serde_json::from_str(card["detail"].as_str().ok_or(())?).map_err(|_| ())?;
    let url = local(detail["url"].as_str().ok_or(())?)?;
    let label = format!("preview-{}", card["runId"].as_str().ok_or(())?);
    let action = detail["action"].as_str().ok_or(())?;
    if action == "open" {
        open(main, &label, url)?;
        return Ok("opened".into());
    }
    let view = main.get_webview_window(&label).ok_or(())?;
    if view.url().map_err(|_| ())? != url {
        return Err(());
    }
    let operation=match action {
 "read"=>"return document.body.innerText.slice(0,8000)".to_owned(),
 "up"=>"window.scrollBy(0,-500);return 'up'".to_owned(),
 "down"=>"window.scrollBy(0,500);return 'down'".to_owned(),
 "click"=>format!("const list=Array.from(document.querySelectorAll('button:not(:disabled)')).filter(b=>b.innerText.trim()==={} && b.getClientRects().length);if(list.length!==1)return null;list[0].click();return 'clicked'",json!(detail["label"].as_str().ok_or(())?)),
 _=>return Err(())
 };
    let js = format!(
        "(()=>{{if(location.href!=={})return null;{operation}}})()",
        json!(url.as_str())
    );
    let (tx, mut rx) = mpsc::channel(1);
    view.eval_with_callback(js, move |value| {
        let _ = tx.try_send(value);
    })
    .map_err(|_| ())?;
    let result = tokio::time::timeout(std::time::Duration::from_secs(4), rx.recv())
        .await
        .map_err(|_| ())?
        .ok_or(())?;
    serde_json::from_str::<String>(&result).map_err(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_literal_local_preview_urls() {
        assert!(local("http://127.0.0.1:3000/index.html").is_ok());
        for raw in [
            "file:///tmp/a",
            "http://127.0.0.1:22/",
            "http://127.0.0.1:4000@evil.net/",
            "http://localhost:5000/",
            "http://127.0.0.1:3000/?token=x",
            "tauri://localhost/",
        ] {
            assert!(local(raw).is_err());
        }
    }
}
