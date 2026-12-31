use axum::{
    extract::Path,
    http::{header, StatusCode},
    response::{Html, IntoResponse, Response},
};

const INDEX_HTML_EMBED: &str = include_str!("../../../web/index.html");
const STYLES_CSS_EMBED: &str = include_str!("../../../web/styles.css");
const LWC_JS_EMBED: &str =
    include_str!("../../../web/vendor/lightweight-charts.standalone.production.js");
const SUPABASE_JS_EMBED: &str = include_str!("../../../web/vendor/supabase.min.js");
const MANIFEST_JSON_EMBED: &str = include_str!("../../../web/site.webmanifest");
const FAVICON_PNG_EMBED: &[u8] = include_bytes!("../../../web/favicon.png");
const APPLE_ICON_PNG_EMBED: &[u8] = include_bytes!("../../../web/apple-touch-icon.png");
const LOGO_64_PNG_EMBED: &[u8] = include_bytes!("../../../web/assets/logo-64.png");
const LOGO_128_PNG_EMBED: &[u8] = include_bytes!("../../../web/assets/logo-128.png");
const LOGO_512_PNG_EMBED: &[u8] = include_bytes!("../../../web/assets/logo-512.png");
const HERO_BANNER_JPG_EMBED: &[u8] = include_bytes!("../../../web/assets/hero-banner.jpg");
const HERO_PULSE_ART_JPG_EMBED: &[u8] = include_bytes!("../../../web/assets/hero-pulse-art.jpg");
const COACH_VISUAL_JPG_EMBED: &[u8] = include_bytes!("../../../web/assets/coach-visual.jpg");

pub async fn serve_index() -> Html<String> {
    let raw = tokio::fs::read_to_string("web/index.html")
        .await
        .unwrap_or_else(|_| INDEX_HTML_EMBED.to_string());
    let html = if raw.contains("<base ") {
        raw
    } else {
        raw.replacen("<head>", "<head>\n  <base href=\"/\" />", 1)
    };
    Html(html)
}

pub async fn serve_css() -> Response {
    let css = tokio::fs::read_to_string("web/styles.css")
        .await
        .unwrap_or_else(|_| STYLES_CSS_EMBED.to_string());
    ([(header::CONTENT_TYPE, "text/css; charset=utf-8")], css).into_response()
}

fn embedded_src_module(rel: &str) -> Option<&'static str> {
    match rel {
        "main.js" => Some(include_str!("../../../web/src/main.js")),
        "router.js" => Some(include_str!("../../../web/src/router.js")),
        "store.js" => Some(include_str!("../../../web/src/store.js")),
        "utils/format.js" => Some(include_str!("../../../web/src/utils/format.js")),
        "utils/entityIcons.js" => Some(include_str!("../../../web/src/utils/entityIcons.js")),
        "utils/i18n.js" => Some(include_str!("../../../web/src/utils/i18n.js")),
        "services/liveIntel.js" => Some(include_str!("../../../web/src/services/liveIntel.js")),
        "services/liveTicker.js" => Some(include_str!("../../../web/src/services/liveTicker.js")),
        "services/engine.js" => Some(include_str!("../../../web/src/services/engine.js")),
        "services/cloudSync.js" => Some(include_str!("../../../web/src/services/cloudSync.js")),
        "services/aiInsights.js" => Some(include_str!("../../../web/src/services/aiInsights.js")),
        "services/coachBrief.js" => Some(include_str!("../../../web/src/services/coachBrief.js")),
        "services/morningBrief.js" => {
            Some(include_str!("../../../web/src/services/morningBrief.js"))
        }
        "services/alertEngine.js" => Some(include_str!("../../../web/src/services/alertEngine.js")),
        "services/brokerImporter.js" => {
            Some(include_str!("../../../web/src/services/brokerImporter.js"))
        }
        "services/portfolioHealth.js" => {
            Some(include_str!("../../../web/src/services/portfolioHealth.js"))
        }
        "services/roomTracker.js" => Some(include_str!("../../../web/src/services/roomTracker.js")),
        "services/filing13fBrief.js" => {
            Some(include_str!("../../../web/src/services/filing13fBrief.js"))
        }
        "charts/theme.js" => Some(include_str!("../../../web/src/charts/theme.js")),
        "charts/gestures.js" => Some(include_str!("../../../web/src/charts/gestures.js")),
        "charts/canvases.js" => Some(include_str!("../../../web/src/charts/canvases.js")),
        "charts/coachVisuals.js" => Some(include_str!("../../../web/src/charts/coachVisuals.js")),
        "charts/investorVisuals.js" => {
            Some(include_str!("../../../web/src/charts/investorVisuals.js"))
        }
        "charts/terminalCharts.js" => {
            Some(include_str!("../../../web/src/charts/terminalCharts.js"))
        }
        "workers/wasmWorker.js" => Some(include_str!("../../../web/src/workers/wasmWorker.js")),
        "components/shell.js" => Some(include_str!("../../../web/src/components/shell.js")),
        "components/aiBriefCard.js" => {
            Some(include_str!("../../../web/src/components/aiBriefCard.js"))
        }
        "components/commandModal.js" => {
            Some(include_str!("../../../web/src/components/commandModal.js"))
        }
        "pages/membershipPage.js" => Some(include_str!("../../../web/src/pages/membershipPage.js")),
        "pages/legalPage.js" => Some(include_str!("../../../web/src/pages/legalPage.js")),
        "services/membership.js" => Some(include_str!("../../../web/src/services/membership.js")),
        "services/memberLocks.js" => Some(include_str!("../../../web/src/services/memberLocks.js")),
        "services/legalContent.js" => {
            Some(include_str!("../../../web/src/services/legalContent.js"))
        }
        "components/activation.js" => {
            Some(include_str!("../../../web/src/components/activation.js"))
        }
        "components/inviteGate.js" => {
            Some(include_str!("../../../web/src/components/inviteGate.js"))
        }
        "components/parameterRail.js" => {
            Some(include_str!("../../../web/src/components/parameterRail.js"))
        }
        "pages/homePage.js" => Some(include_str!("../../../web/src/pages/homePage.js")),
        "pages/investorPage.js" => Some(include_str!("../../../web/src/pages/investorPage.js")),
        "pages/institutionsPage.js" => {
            Some(include_str!("../../../web/src/pages/institutionsPage.js"))
        }
        "pages/screenerPage.js" => Some(include_str!("../../../web/src/pages/screenerPage.js")),
        "pages/portfolioPage.js" => Some(include_str!("../../../web/src/pages/portfolioPage.js")),
        "pages/portfolioHealthPanel.js" => Some(include_str!(
            "../../../web/src/pages/portfolioHealthPanel.js"
        )),
        "pages/wheelLabPanel.js" => Some(include_str!("../../../web/src/pages/wheelLabPanel.js")),
        "pages/coachPage.js" => Some(include_str!("../../../web/src/pages/coachPage.js")),
        "pages/coachTaxPanel.js" => Some(include_str!("../../../web/src/pages/coachTaxPanel.js")),
        "pages/coachRoomPanel.js" => Some(include_str!("../../../web/src/pages/coachRoomPanel.js")),
        "pages/terminalPage.js" => Some(include_str!("../../../web/src/pages/terminalPage.js")),
        "pages/researchPage.js" => Some(include_str!("../../../web/src/pages/researchPage.js")),
        "pages/brokerPage.js" => Some(include_str!("../../../web/src/pages/brokerPage.js")),
        "pages/workspacePage.js" => Some(include_str!("../../../web/src/pages/workspacePage.js")),
        "pages/auditPage.js" => Some(include_str!("../../../web/src/pages/auditPage.js")),
        "pages/authPage.js" => Some(include_str!("../../../web/src/pages/authPage.js")),
        _ => None,
    }
}

pub async fn serve_src_module(Path(path): Path<String>) -> Response {
    let clean = path.trim_start_matches('/');
    if clean.is_empty()
        || clean.contains("..")
        || clean.contains('\\')
        || !clean.ends_with(".js")
        || embedded_src_module(clean).is_none()
    {
        return (StatusCode::NOT_FOUND, "Module not found").into_response();
    }
    let disk_path = format!("web/src/{clean}");
    if let Ok(js) = tokio::fs::read_to_string(&disk_path).await {
        return (
            [(
                header::CONTENT_TYPE,
                "application/javascript; charset=utf-8",
            )],
            js,
        )
            .into_response();
    }
    if let Some(embedded) = embedded_src_module(clean) {
        return (
            [(
                header::CONTENT_TYPE,
                "application/javascript; charset=utf-8",
            )],
            embedded,
        )
            .into_response();
    }
    (StatusCode::NOT_FOUND, "Module not found").into_response()
}

pub async fn serve_pkg_asset(Path(path): Path<String>) -> Response {
    let clean = path.trim_start_matches('/');
    if clean.is_empty() || clean.contains("..") || clean.contains('\\') || clean.contains('/') {
        return (StatusCode::NOT_FOUND, "WASM asset not found").into_response();
    }
    let content_type = if clean.ends_with(".wasm") {
        "application/wasm"
    } else if clean.ends_with(".js") {
        "application/javascript; charset=utf-8"
    } else {
        return (StatusCode::NOT_FOUND, "Unsupported pkg asset").into_response();
    };
    let disk_path = format!("dist/pkg/{clean}");
    match tokio::fs::read(&disk_path).await {
        Ok(bytes) => ([(header::CONTENT_TYPE, content_type)], bytes).into_response(),
        Err(_) => (StatusCode::NOT_FOUND, "WASM pkg not built locally").into_response(),
    }
}

pub async fn serve_lwc_js() -> Response {
    let js = tokio::fs::read_to_string("web/vendor/lightweight-charts.standalone.production.js")
        .await
        .unwrap_or_else(|_| LWC_JS_EMBED.to_string());
    (
        [(
            header::CONTENT_TYPE,
            "application/javascript; charset=utf-8",
        )],
        js,
    )
        .into_response()
}

pub async fn serve_supabase_js() -> Response {
    let js = tokio::fs::read_to_string("web/vendor/supabase.min.js")
        .await
        .unwrap_or_else(|_| SUPABASE_JS_EMBED.to_string());
    (
        [(
            header::CONTENT_TYPE,
            "application/javascript; charset=utf-8",
        )],
        js,
    )
        .into_response()
}

pub async fn serve_manifest_json() -> Response {
    let json = tokio::fs::read_to_string("web/site.webmanifest")
        .await
        .unwrap_or_else(|_| MANIFEST_JSON_EMBED.to_string());
    (
        [(
            header::CONTENT_TYPE,
            "application/manifest+json; charset=utf-8",
        )],
        json,
    )
        .into_response()
}

async fn serve_png_asset(disk_path: &str, embedded: &'static [u8]) -> Response {
    let bytes = tokio::fs::read(disk_path)
        .await
        .unwrap_or_else(|_| embedded.to_vec());
    ([(header::CONTENT_TYPE, "image/png")], bytes).into_response()
}

pub async fn serve_favicon_png() -> Response {
    serve_png_asset("web/favicon.png", FAVICON_PNG_EMBED).await
}

pub async fn serve_apple_icon_png() -> Response {
    serve_png_asset("web/apple-touch-icon.png", APPLE_ICON_PNG_EMBED).await
}

pub async fn serve_logo_64_png() -> Response {
    serve_png_asset("web/assets/logo-64.png", LOGO_64_PNG_EMBED).await
}

pub async fn serve_logo_128_png() -> Response {
    serve_png_asset("web/assets/logo-128.png", LOGO_128_PNG_EMBED).await
}

pub async fn serve_logo_512_png() -> Response {
    serve_png_asset("web/assets/logo-512.png", LOGO_512_PNG_EMBED).await
}

async fn serve_jpeg_asset(disk_path: &str, embedded: &'static [u8]) -> Response {
    let bytes = tokio::fs::read(disk_path)
        .await
        .unwrap_or_else(|_| embedded.to_vec());
    ([(header::CONTENT_TYPE, "image/jpeg")], bytes).into_response()
}

pub async fn serve_hero_banner_jpg() -> Response {
    serve_jpeg_asset("web/assets/hero-banner.jpg", HERO_BANNER_JPG_EMBED).await
}

pub async fn serve_hero_pulse_art_jpg() -> Response {
    serve_jpeg_asset("web/assets/hero-pulse-art.jpg", HERO_PULSE_ART_JPG_EMBED).await
}

pub async fn serve_coach_visual_jpg() -> Response {
    serve_jpeg_asset("web/assets/coach-visual.jpg", COACH_VISUAL_JPG_EMBED).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_serve_src_and_pkg_reject_path_traversal() {
        let r1 = serve_src_module(Path("../styles.css".to_string())).await;
        assert_eq!(r1.status(), StatusCode::NOT_FOUND);
        let r2 = serve_src_module(Path("router.js.bak".to_string())).await;
        assert_eq!(r2.status(), StatusCode::NOT_FOUND);
        let r3 = serve_pkg_asset(Path("../secret.txt".to_string())).await;
        assert_eq!(r3.status(), StatusCode::NOT_FOUND);
        let r4 = serve_src_module(Path("router.js".to_string())).await;
        assert_eq!(r4.status(), StatusCode::OK);
    }
}
