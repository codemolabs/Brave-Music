use adblock::lists::{FilterSet, ParseOptions};
use adblock::request::Request;
use adblock::resources::{PermissionMask, Resource};
use adblock::Engine;
use flate2::read::GzDecoder;
use napi::bindgen_prelude::*;
use napi_derive::napi;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InitConfig {
    #[serde(default)]
    pub filter_paths: Vec<String>,
    #[serde(default)]
    pub resources_path: Option<String>,
    #[serde(default)]
    pub cache_dir: Option<String>,
    #[serde(default = "default_true")]
    pub aggressive: bool,
}

fn default_true() -> bool {
    true
}

#[napi(object)]
#[derive(Clone, Debug)]
pub struct ShieldsInitInfo {
    pub ok: bool,
    pub aggressive: bool,
    pub from_cache: bool,
    pub rules_count: u32,
    pub resources_count: u32,
    pub fingerprint: String,
    pub adblock_version: String,
}

#[napi(object)]
#[derive(Clone, Debug)]
pub struct NetworkMatchResult {
    pub blocked: bool,
    pub important: bool,
    pub redirect: Option<String>,
    pub rewritten_url: Option<String>,
    pub has_exception: bool,
}

#[napi(object)]
#[derive(Clone, Debug)]
pub struct CosmeticResourcesResult {
    pub hide_selectors: Vec<String>,
    pub procedural_actions: Vec<String>,
    pub exceptions: Vec<String>,
    pub injected_script: String,
    pub generichide: bool,
}

struct ShieldsState {
    engine: Engine,
    info: ShieldsInitInfo,
}

static SHIELDS_STATE: OnceLock<Mutex<Option<ShieldsState>>> = OnceLock::new();

fn state_lock() -> &'static Mutex<Option<ShieldsState>> {
    SHIELDS_STATE.get_or_init(|| Mutex::new(None))
}

fn read_maybe_gzip_bytes(path: &Path) -> std::result::Result<Vec<u8>, String> {
    let raw = fs::read(path).map_err(|e| format!("Failed reading {}: {e}", path.display()))?;
    if path.extension().and_then(|s| s.to_str()) == Some("gz")
        || (raw.len() >= 2 && raw[0] == 0x1f && raw[1] == 0x8b)
    {
        let mut decoder = GzDecoder::new(&raw[..]);
        let mut out = Vec::new();
        decoder
            .read_to_end(&mut out)
            .map_err(|e| format!("Failed decompressing {}: {e}", path.display()))?;
        Ok(out)
    } else {
        Ok(raw)
    }
}

fn compute_inputs_fingerprint(config: &InitConfig, raw_blobs: &[&[u8]]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"adblock-0.14.0|v1|");
    hasher.update(if config.aggressive {
        b"aggressive|".as_slice()
    } else {
        b"standard|".as_slice()
    });
    for path in &config.filter_paths {
        hasher.update(path.as_bytes());
        hasher.update(b"|");
    }
    for blob in raw_blobs {
        let len_bytes = (blob.len() as u64).to_le_bytes();
        hasher.update(len_bytes);
        hasher.update(blob);
    }
    hex::encode(hasher.finalize())
}

fn write_cache_secure(cache_path: &Path, bytes: &[u8]) {
    if let Some(parent) = cache_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let tmp_path = cache_path.with_extension("dat.tmp");
    if fs::write(&tmp_path, bytes).is_ok() {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600));
        }
        let _ = fs::rename(&tmp_path, cache_path);
    }
}

pub fn build_engine_from_config(config: &InitConfig) -> std::result::Result<(Engine, ShieldsInitInfo), String> {
    let mut filter_blobs: Vec<Vec<u8>> = Vec::with_capacity(config.filter_paths.len());
    for path_str in &config.filter_paths {
        let p = Path::new(path_str);
        if p.exists() {
            filter_blobs.push(read_maybe_gzip_bytes(p)?);
        }
    }

    let resources_bytes: Vec<u8> = if let Some(ref res_path) = config.resources_path {
        let p = Path::new(res_path);
        if p.exists() {
            read_maybe_gzip_bytes(p)?
        } else {
            b"[]".to_vec()
        }
    } else {
        b"[]".to_vec()
    };

    let mut hash_slices: Vec<&[u8]> = filter_blobs.iter().map(|b| b.as_slice()).collect();
    hash_slices.push(&resources_bytes);
    let fingerprint = compute_inputs_fingerprint(config, &hash_slices);

    let resources: Vec<Resource> = serde_json::from_slice(&resources_bytes)
        .map_err(|e| format!("Invalid Brave resources JSON: {e}"))?;
    let resources_count = resources.len() as u32;

    let cache_path: Option<PathBuf> = config.cache_dir.as_ref().map(|dir| {
        Path::new(dir).join(format!("brave-shields-{}.dat", &fingerprint[..16]))
    });

    let mut from_cache = false;
    let mut engine = if let Some(ref cp) = cache_path {
        if cp.exists() {
            if let Ok(cached_bytes) = fs::read(cp) {
                let mut empty_engine = Engine::new_with_filter_set(FilterSet::new(false));
                if empty_engine.deserialize(&cached_bytes).is_ok() {
                    from_cache = true;
                    Some(empty_engine)
                } else {
                    None
                }
            } else {
                None
            }
        } else {
            None
        }
    } else {
        None
    };

    let mut rules_count: u32 = 0;
    if engine.is_none() {
        let mut filter_set = FilterSet::new(false);
        let opts = ParseOptions {
            permissions: PermissionMask::from_bits(0xff),
            ..ParseOptions::default()
        };

        for blob in &filter_blobs {
            let text = String::from_utf8_lossy(blob).into_owned();
            let record = filter_set.add_filter_list(text, opts);
            let _ = record;
        }

        let built = Engine::new_with_filter_set(filter_set);
        if let Some(ref cp) = cache_path {
            let serialized = built.serialize();
            write_cache_secure(cp, &serialized);
        }
        engine = Some(built);
    }

    let mut engine = engine.expect("engine initialized");
    // Count valid non-comment rules heuristically from blobs cleanly without requiring debug metadata
    for blob in &filter_blobs {
        let text = String::from_utf8_lossy(blob);
        rules_count = rules_count.saturating_add(
            text.lines()
                .filter(|line| {
                    let t = line.trim();
                    !t.is_empty() && !t.starts_with('!') && !t.starts_with('[')
                })
                .count() as u32,
        );
    }

    engine.use_resources(resources);

    let info = ShieldsInitInfo {
        ok: true,
        aggressive: config.aggressive,
        from_cache,
        rules_count,
        resources_count,
        fingerprint,
        adblock_version: "0.14.0".to_string(),
    };

    Ok((engine, info))
}

#[napi]
pub fn init_shields(config_json: String) -> Result<ShieldsInitInfo> {
    let config: InitConfig = serde_json::from_str(&config_json)
        .map_err(|e| Error::from_reason(format!("Invalid initShields config: {e}")))?;

    let (engine, info) = build_engine_from_config(&config).map_err(Error::from_reason)?;

    let mut guard = state_lock()
        .lock()
        .map_err(|_| Error::from_reason("Brave Shields mutex poisoned"))?;
    *guard = Some(ShieldsState {
        engine,
        info: info.clone(),
    });

    Ok(info)
}

#[napi]
pub fn check_request(
    url: String,
    source_url: String,
    request_type: String,
    method: Option<String>,
) -> NetworkMatchResult {
    let guard = match state_lock().lock() {
        Ok(g) => g,
        Err(_) => {
            return NetworkMatchResult {
                blocked: false,
                important: false,
                redirect: None,
                rewritten_url: None,
                has_exception: false,
            };
        }
    };

    let Some(state) = guard.as_ref() else {
        return NetworkMatchResult {
            blocked: false,
            important: false,
            redirect: None,
            rewritten_url: None,
            has_exception: false,
        };
    };

    let req = match Request::new(
        &url,
        &source_url,
        &request_type,
        method.as_deref().unwrap_or("get"),
    ) {
        Ok(r) => r,
        Err(_) => {
            return NetworkMatchResult {
                blocked: false,
                important: false,
                redirect: None,
                rewritten_url: None,
                has_exception: false,
            };
        }
    };

    let res = state.engine.check_network_request(&req);
    NetworkMatchResult {
        blocked: res.should_block(),
        important: res.important,
        redirect: res.redirect,
        rewritten_url: res.rewritten_url,
        has_exception: res.exception.is_some(),
    }
}

#[napi]
pub fn get_cosmetic_resources(page_url: String) -> CosmeticResourcesResult {
    let guard = match state_lock().lock() {
        Ok(g) => g,
        Err(_) => {
            return CosmeticResourcesResult {
                hide_selectors: Vec::new(),
                procedural_actions: Vec::new(),
                exceptions: Vec::new(),
                injected_script: String::new(),
                generichide: false,
            };
        }
    };

    let Some(state) = guard.as_ref() else {
        return CosmeticResourcesResult {
            hide_selectors: Vec::new(),
            procedural_actions: Vec::new(),
            exceptions: Vec::new(),
            injected_script: String::new(),
            generichide: false,
        };
    };

    let res = state.engine.url_cosmetic_resources(&page_url);
    CosmeticResourcesResult {
        hide_selectors: res.hide_selectors.into_iter().collect(),
        procedural_actions: res.procedural_actions.into_iter().collect(),
        exceptions: res.exceptions.into_iter().collect(),
        injected_script: res.injected_script,
        generichide: res.generichide,
    }
}

#[napi]
pub fn get_hidden_class_id_selectors(
    classes: Vec<String>,
    ids: Vec<String>,
    exceptions: Vec<String>,
) -> Vec<String> {
    let guard = match state_lock().lock() {
        Ok(g) => g,
        Err(_) => return Vec::new(),
    };
    let Some(state) = guard.as_ref() else {
        return Vec::new();
    };
    let exc_set: std::collections::HashSet<String> = exceptions.into_iter().collect();
    state
        .engine
        .hidden_class_id_selectors(&classes, &ids, &exc_set)
}

#[napi]
pub fn get_shields_info() -> Option<ShieldsInitInfo> {
    let guard = state_lock().lock().ok()?;
    guard.as_ref().map(|s| s.info.clone())
}

#[cfg(test)]
mod tests {
    use super::*;
    use adblock::resources::{MimeType, ResourceType};
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use std::io::Write;
    use tempfile::TempDir;

    fn make_test_resource(name: &str, aliases: Vec<String>, kind: MimeType, b64: &str) -> Resource {
        Resource {
            name: name.to_string(),
            aliases,
            kind: ResourceType::Mime(kind),
            content: b64.to_string(),
            dependencies: Vec::new(),
            permission: PermissionMask::default(),
        }
    }

    #[test]
    fn engine_blocks_ads_redirects_and_injects_ytm_scriptlets_with_cache() {
        let dir = TempDir::new().unwrap();
        let filters_gz = dir.path().join("filters.txt.gz");
        let resources_gz = dir.path().join("resources.json.gz");
        let cache_dir = dir.path().join("cache");

        let rules = "\
||doubleclick.net^\n\
||youtube.com/pagead/\n\
||youtube.com/youtubei/v1/player/ad_break^\n\
||googlevideo.com/videoplayback?*&oad=\n\
||scdn.co/mp3-ad/$media,redirect=noop-1s.mp4,domain=open.spotify.com\n\
music.youtube.com##+js(set, ytInitialPlayerResponse.adPlacements, undefined)\n\
music.youtube.com##ytmusic-upsell-dialog-renderer\n";

        let mut enc = GzEncoder::new(Vec::new(), Compression::default());
        enc.write_all(rules.as_bytes()).unwrap();
        fs::write(&filters_gz, enc.finish().unwrap()).unwrap();

        // Base64 of: (() => { window.__setConstCalled = '{{1}}'; })();
        let set_b64 = "KCgpID0+IHsgd2luZG93Ll9fc2V0Q29uc3RDYWxsZWQgPSAne3sxfX0nOyB9KSgpOw==";
        let set_alias = make_test_resource(
            "set-constant.js",
            vec!["set.js".to_string()],
            MimeType::ApplicationJavascript,
            set_b64,
        );
        // Base64 of: MP4
        let noop_mp4 = make_test_resource(
            "noop-1s.mp4",
            Vec::new(),
            MimeType::from_extension("noop-1s.mp4"),
            "TVA0",
        );

        let res_json = serde_json::to_vec(&vec![set_alias, noop_mp4]).unwrap();
        let mut enc_res = GzEncoder::new(Vec::new(), Compression::default());
        enc_res.write_all(&res_json).unwrap();
        fs::write(&resources_gz, enc_res.finish().unwrap()).unwrap();

        let cfg = InitConfig {
            filter_paths: vec![filters_gz.to_string_lossy().into_owned()],
            resources_path: Some(resources_gz.to_string_lossy().into_owned()),
            cache_dir: Some(cache_dir.to_string_lossy().into_owned()),
            aggressive: true,
        };

        let (engine, info1) = build_engine_from_config(&cfg).unwrap();
        assert!(!info1.from_cache);
        assert_eq!(info1.resources_count, 2);

        let req_ad = Request::new(
            "https://googleads.g.doubleclick.net/pagead/id",
            "https://music.youtube.com/",
            "xhr",
            "get",
        )
        .unwrap();
        assert!(engine.check_network_request(&req_ad).should_block());

        let req_yt_break = Request::new(
            "https://music.youtube.com/youtubei/v1/player/ad_break?key=abc",
            "https://music.youtube.com/",
            "xhr",
            "post",
        )
        .unwrap();
        assert!(engine.check_network_request(&req_yt_break).should_block());

        let req_spotify_ad = Request::new(
            "https://audio-fa.scdn.co/mp3-ad/spot123.mp3",
            "https://open.spotify.com/",
            "media",
            "get",
        )
        .unwrap();
        let spotify_res = engine.check_network_request(&req_spotify_ad);
        assert!(spotify_res.should_block());
        assert!(spotify_res.redirect.unwrap().starts_with("data:"));

        let req_ok = Request::new(
            "https://music.youtube.com/youtubei/v1/player",
            "https://music.youtube.com/",
            "xhr",
            "post",
        )
        .unwrap();
        assert!(!engine.check_network_request(&req_ok).should_block());

        let cos = engine.url_cosmetic_resources("https://music.youtube.com/watch?v=123");
        assert!(cos.hide_selectors.contains("ytmusic-upsell-dialog-renderer"));
        assert!(cos.injected_script.contains("ytInitialPlayerResponse.adPlacements"));

        // Second load must deserialize directly from .dat cache cleanly
        let (cached_engine, info2) = build_engine_from_config(&cfg).unwrap();
        assert!(info2.from_cache);
        assert!(cached_engine.check_network_request(&req_ad).should_block());
        assert!(!cached_engine.check_network_request(&req_ok).should_block());
    }
}
