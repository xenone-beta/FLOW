//! Release selection is repeated at install time. The UI supplies a tag, never URLs.
use super::*;
use serde::de::DeserializeOwned;

// Oldest supported FLOW Alpha package.
const FIRST_PAIRED_BUILD: &str = "0.1.2";

pub(super) fn stable(tag: &str) -> Option<SemVer> {
    let version = parse_semver(tag)?;
    (tag == format!("v{}.{}.{}", version.major, version.minor, version.patch)).then_some(version)
}

fn rollback_version(tag: &str) -> Result<SemVer> {
    let version = stable(tag).context("Invalid FLOW version")?;
    ensure!(
        version >= parse_semver(FIRST_PAIRED_BUILD).unwrap()
            && version < parse_semver(CURRENT_VERSION).context("Invalid launcher version")?,
        "Choose an older FLOW release from v{FIRST_PAIRED_BUILD} onward"
    );
    Ok(version)
}

pub(super) fn response_text(response: reqwest::blocking::Response, limit: u64) -> Result<String> {
    ensure!(allowed_response_url(response.url()), "Unexpected release host");
    let mut text = String::new();
    response.take(limit + 1).read_to_string(&mut text)?;
    ensure!(
        text.len() as u64 <= limit,
        "Release response exceeds size limit"
    );
    Ok(text)
}

fn fetch<T: DeserializeOwned>(source: Source, suffix: &str) -> Result<T> {
    let client = http_client(Duration::from_secs(20))?;
    let request = client.get(format!("{}{suffix}", source.api()))
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28");
    let name = source.name();
    let response = request
        .send()
        .with_context(|| format!("Checking {name} for releases"))?;
    ensure!(
        response.status().is_success(),
        "{name} returned HTTP {}",
        response.status()
    );
    serde_json::from_str(&response_text(response, 8 * 1024 * 1024)?)
        .with_context(|| format!("Parsing {name} release metadata"))
}

// A channel has its own canonical tag and asset name. Never infer one
// from the release title or accept a caller-supplied download URL.
fn split_tag(tag: &str) -> Option<(&str, &'static str)> {
    let (base, channel) = if let Some(base) = tag.strip_suffix("-alpha") {
        (base, "alpha")
    } else if let Some(base) = tag.strip_suffix("-beta") {
        (base, "beta")
    } else {
        (tag, "stable")
    };
    stable(base)?;
    Some((base, channel))
}

fn asset_name(base: &str, channel: &str) -> String {
    let version = &base[1..];
    if channel == "stable" { format!("FLOW-{version}-win64.zip") }
    else { format!("FLOW-{version}-{}-win64.zip", channel.to_ascii_uppercase()) }
}

fn info(source: Source, release: GitHubRelease, requested: Option<&str>) -> Result<UpdateInfo> {
    let tag = release.tag_name.as_str();
    let (base, channel) = split_tag(tag).context("Invalid FLOW release tag")?;
    ensure!(!release.draft && release.prerelease == (channel != "stable"), "Invalid FLOW release channel");
    if let Some(expected) = requested {
        ensure!(
            tag == expected,
            "Requested {expected}, but {} returned {tag}",
            source.name()
        );
    }
    let page = source.page();
    let release_url = format!("{page}/tag/{tag}");
    ensure!(release.html_url == release_url, "Unexpected release page");
    let asset = |name: &str| -> Result<&GitHubAsset> {
        let mut matches = release
            .assets
            .iter()
            .filter(|a| a.name.eq_ignore_ascii_case(name));
        let file = matches
            .next()
            .with_context(|| format!("{tag} is missing {name}"))?;
        ensure!(
            matches.next().is_none() && file.name == name,
            "Ambiguous release asset {name}"
        );
        ensure!(
            file.browser_download_url == format!("{page}/download/{tag}/{name}"),
            "Unexpected {name} URL for {tag}"
        );
        Ok(file)
    };
    let number = &base[1..];
    let zip = asset(&asset_name(base, channel))?;
    let sums = asset(CHECKSUMS_NAME)?;
    ensure!(
        (1..=MAX_RELEASE_ZIP).contains(&zip.size) && (1..=65536).contains(&sums.size),
        "Invalid release asset size"
    );
    let latest_version = number.to_owned();
    Ok(UpdateInfo {
        current_version: CURRENT_VERSION.to_owned(),
        update_available: is_newer(CURRENT_VERSION, &latest_version),
        latest_version,
        release_name: release
            .name
            .filter(|n| !n.trim().is_empty())
            .unwrap_or_else(|| tag.to_owned()),
        release_url,
        notes: release.body.unwrap_or_default(),
        asset_url: Some(zip.browser_download_url.clone()),
        asset_size: Some(zip.size),
        checksums_url: Some(sums.browser_download_url.clone()),
        source: source.name().to_owned(),
    })
}

pub(super) fn latest(channel: &str) -> Result<UpdateInfo> {
    ensure!(matches!(channel, "alpha" | "beta" | "stable"), "Invalid update channel");
    let releases: Vec<GitHubRelease> = fetch(Source::GitHub, "?per_page=100")?;
    releases.into_iter()
        .filter(|r| split_tag(&r.tag_name).is_some_and(|(_, c)| c == channel))
        .filter_map(|r| info(Source::GitHub, r, None).ok())
        .max_by_key(|i| parse_semver(&i.latest_version))
        .with_context(|| format!("No FLOW releases on {channel}"))
}

pub(super) fn release(source: Source, tag: Option<&str>) -> Result<UpdateInfo> {
    ensure!(source == Source::GitHub, "Only FLOW on GitHub is supported");
    let Some(tag) = tag else { return latest("beta") };
    ensure!(split_tag(tag).is_some(), "Invalid release tag");
    info(source, fetch(source, &format!("/tags/{tag}"))?, Some(tag))
}

pub(super) fn rollback(tag: &str) -> Result<UpdateInfo> {
    let (base, _) = split_tag(tag).context("Invalid FLOW tag")?;
    rollback_version(base)?;
    release(Source::GitHub, Some(tag))
}

fn eligible(source: Source, releases: Vec<GitHubRelease>) -> Vec<UpdateInfo> {
    let mut versions = std::collections::BTreeMap::new();
    for release in releases {
        if let Some((base, channel)) = split_tag(&release.tag_name)
            && let Ok(version) = rollback_version(base)
            && let Ok(info) = info(source, release, None)
        {
            versions.entry((version, channel)).or_insert(info);
        }
    }
    versions.into_values().rev().collect()
}

fn list(source: Source) -> Result<Vec<UpdateInfo>> {
    let suffix = match source {
        Source::GitHub => "?per_page=100",
    };
    Ok(eligible(source, fetch(source, suffix)?))
}

pub fn previous_releases() -> Result<Vec<UpdateInfo>> {
    list(Source::GitHub)
}

// The checksum authenticates the ZIP against the release metadata. Check the
// actual payload as well to catch mislabelled or mixed release artifacts.
pub(super) fn build_stamp(exe: &[u8]) -> Result<&[u8]> {
    ensure!(exe.starts_with(b"MZ"), "Not a FLOW executable");
    scan_stamp(exe)?.context("Missing FLOW build ID")
}

// Retain the overlap so a stamp split at a read boundary is still validated.
// Scan through EOF to reject conflicting stamps even in separate chunks.
pub(super) fn read_stamp(input: &mut impl Read, expected: u64) -> Result<[u8; 28]> {
    const OVERLAP: usize = b"FLOW-BUILD-ID:".len() + 28 - 1;
    let mut buffer = vec![0u8; 64 * 1024 + OVERLAP];
    input.read_exact(&mut buffer[..2])?;
    ensure!(&buffer[..2] == b"MZ", "Not a FLOW executable");
    let mut count = 2u64;
    let mut kept = 0;
    let mut found: Option<[u8; 28]> = None;
    loop {
        let n = input.read(&mut buffer[kept..])?;
        if n == 0 { break; }
        count += n as u64;
        ensure!(count <= expected, "Executable size changed");
        let end = kept + n;
        if let Some(id) = scan_stamp(&buffer[..end])? {
            let id: [u8; 28] = id.try_into()?;
            ensure!(found.is_none_or(|old| old == id), "Conflicting FLOW build IDs");
            found = Some(id);
        }
        kept = end.min(OVERLAP);
        buffer.copy_within(end-kept..end, 0);
    }
    ensure!(count == expected, "Executable size changed");
    found.context("Missing FLOW build ID")
}

fn scan_stamp(exe: &[u8]) -> Result<Option<&[u8]>> {
    let mut stamp = None;
    for (offset, _) in exe.iter().enumerate().filter(|(_, b)| **b == b'F') {
        let Some(id) = exe[offset..]
            .strip_prefix(b"FLOW-BUILD-ID:")
            .and_then(|tail| tail.get(..28))
        else {
            continue;
        };
        if id[..12].iter().all(u8::is_ascii_hexdigit)
            && id[12] == b'-'
            && id[13..27].iter().all(u8::is_ascii_digit)
            && id[27] == b';'
        {
            ensure!(
                stamp.is_none_or(|prev| prev == id),
                "Conflicting FLOW build IDs"
            );
            stamp = Some(id);
        }
    }
    Ok(stamp)
}

// A suffix alone does not prove this is a self-update artifact. The runner
// also carries a build ID, so require the launcher's config filename as well.
pub(super) fn launcher_backup(bytes: &[u8]) -> bool {
    const CONFIG: &[u8] = b"launcher-config.json";
    build_stamp(bytes).is_ok() && bytes.windows(CONFIG.len()).any(|word| word == CONFIG)
}

pub(super) fn verify_pair(tag: &str, core: &[u8], launcher: &[u8]) -> Result<()> {
    let version = stable(tag).context("Invalid FLOW package version")?;
    ensure!(
        build_stamp(core)? == build_stamp(launcher)?,
        "Launcher and runner builds do not match"
    );
    // Tauri writes both file and product versions in VS_FIXEDFILEINFO.
    // Include its resource key and padding to avoid matching a stray DWORD.
    let ms =
        u32::from(u16::try_from(version.major)?) << 16 | u32::from(u16::try_from(version.minor)?);
    let ls = u32::from(u16::try_from(version.patch)?) << 16;
    let fixed: Vec<u8> = [0xfeef04bd, 0x10000, ms, ls, ms, ls]
        .into_iter()
        .flat_map(u32::to_le_bytes)
        .collect();
    let key = b"V\0S\0_\0V\0E\0R\0S\0I\0O\0N\0_\0I\0N\0F\0O\0\0\0\0\0";
    ensure!(
        launcher.iter().enumerate().any(|(i, byte)| *byte == 0xbd
            && launcher[..i].ends_with(key)
            && launcher[i..].starts_with(&fixed)),
        "Downloaded launcher does not report version {tag}"
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(source: Source, tag: &str) -> GitHubRelease {
        GitHubRelease {
            tag_name: tag.into(),
            name: None,
            body: None,
            html_url: format!("{}/tag/{tag}", source.page()),
            draft: false,
            prerelease: true,
            assets: [format!("FLOW-{}-ALPHA-win64.zip", tag[1..].trim_end_matches("-alpha")), CHECKSUMS_NAME.to_string()]
                .map(|name| GitHubAsset {
                    name: name.clone(),
                    size: 42,
                    browser_download_url: format!("{}/download/{tag}/{name}", source.page()),
                })
                .into(),
        }
    }

    #[test]
    fn packaged_windows_release_matches_launcher_and_shader_inventory() {
        let Some(path) = std::env::var_os("FLOW_TEST_ARCHIVE") else { return };
        shader_inventory(File::open(&path).unwrap()).unwrap();
        install::unpack(File::open(&path).unwrap(), Some(&format!("v{CURRENT_VERSION}"))).unwrap();
    }

    #[test]
    fn streaming_build_id_checks_boundaries_and_conflicts() {
        let mut bytes = b"MZ".to_vec();
        bytes.resize(65570, 0);
        bytes.extend_from_slice(b"FLOW-BUILD-ID:123456789abc-20261212000000;");
        assert_eq!(&read_stamp(&mut bytes.as_slice(), bytes.len() as u64).unwrap(), b"123456789abc-20261212000000;");
        bytes.resize(140000, 0);
        bytes.extend_from_slice(b"FLOW-BUILD-ID:123456789abc-20261212000001;");
        assert!(read_stamp(&mut bytes.as_slice(), bytes.len() as u64).is_err());
    }

    #[test]
    fn channels_require_matching_tags_assets_and_prerelease_flags() {
        for (tag, file, preview) in [
            ("v0.2.0-beta", "FLOW-0.2.0-BETA-win64.zip", true),
            ("v0.2.0", "FLOW-0.2.0-win64.zip", false),
        ] {
            let mut r = fixture(Source::GitHub, tag);
            r.assets[0].name = file.into();
            r.assets[0].browser_download_url = format!("{}/download/{tag}/{file}", Source::GitHub.page());
            r.prerelease = preview;
            assert!(info(Source::GitHub, r, Some(tag)).is_ok());
            assert!(info(Source::GitHub, fixture(Source::GitHub, tag), None).is_err());
        }
        assert!(split_tag("v0.2.0-beta/other").is_none());
    }

    #[test]
    fn accepts_only_canonical_paired_older_versions() {
        for tag in [
            "0.5.0",
            "v0.5",
            "v00.5.0",
            "V0.5.0",
            "v0.5.0 ",
            "v0.5.0/../",
            "v0.5.0+local",
            "v0.5.1-beta",
            "v0.4.14",
            "v999.0.0",
            &format!("v{CURRENT_VERSION}"),
        ] {
            assert!(rollback_version(tag).is_err(), "{tag}");
        }
        assert!(rollback_version("v0.1.2").is_ok());
    }

    #[test]
    fn history_excludes_incomplete_drafts_and_duplicates_and_sorts_numerically() {
        let source = Source::GitHub;
        let mut input: Vec<_> = [
            "v0.1.2-alpha", "v0.1.4-alpha", "v0.1.2-alpha", "v0.1.1-alpha", "v0.1.3-alpha", "v0.1.3-alpha", "v0.1.3-alpha", "v0.1.3-alpha",
        ]
        .map(|tag| fixture(source, tag))
        .into();
        input[4].draft = true;
        input[5].prerelease = false;
        input[6].assets.pop();
        input[7].assets.remove(0);
        assert_eq!(
            eligible(source, input)
                .into_iter()
                .map(|i| i.latest_version)
                .collect::<Vec<_>>(),
            ["0.1.4", "0.1.2"]
        );
    }

    #[test]
    fn github_must_match_requested_tag_and_all_urls() {
        let github = Source::GitHub;
        let tag = "v0.5.0-alpha";
        assert!(info(github, fixture(github, tag), Some(tag)).is_ok());
        assert!(info(github, fixture(github, tag), Some("v0.5.1")).is_err());
        let mut bad = fixture(github, tag);
        bad.assets[1].browser_download_url = "https://example.org/SHA256SUMS.txt".into();
        assert!(info(github, bad, Some(tag)).is_err());
        let mut dup = fixture(github, tag);
        dup.assets.push(fixture(github, tag).assets.remove(0));
        assert!(info(github, dup, Some(tag)).is_err());
    }

    #[test]
    fn launcher_must_match_tag_and_core_stamp() {
        let core = b"MZ...FLOW-BUILD-ID:123456789abc-20261212000000;";
        let mut exe = core.to_vec();
        for c in "VS_VERSION_INFO\0\0".encode_utf16() {
            exe.extend(c.to_le_bytes());
        }
        for word in [0xfeef04bdu32, 0x10000, 5, 0, 5, 0] {
            exe.extend(word.to_le_bytes());
        }
        verify_pair("v0.5.0", core, &exe).unwrap();
        assert!(verify_pair("v0.5.1", core, &exe).is_err());
        exe[20] = b'f';
        assert!(verify_pair("v0.5.0", core, &exe).is_err());
        assert!(build_stamp(b"MZ...FLOW-BUILD-ID:dev;").is_err());
    }

    #[test]
    fn missing_or_null_title_and_notes_use_the_release_tag() {
        for nullable in [false, true] {
            let mut json = serde_json::json!({
                "tag_name":"v0.5.0-alpha", "draft":false, "prerelease":true,
                "html_url":"https://github.com/xenone-beta/FLOW/releases/tag/v0.5.0-alpha"
            });
            if nullable {
                json["name"] = serde_json::Value::Null;
                json["body"] = serde_json::Value::Null;
            }
            let mut release: GitHubRelease = serde_json::from_value(json).unwrap();
            release.assets = fixture(Source::GitHub, "v0.5.0-alpha").assets;
            let result = info(Source::GitHub, release, None).unwrap();
            assert_eq!(result.release_name, "v0.5.0-alpha");
            assert_eq!(result.notes, "");
        }
    }

    #[test]
    #[ignore = "Live read-only request to GitHub"]
    fn official_history_tags_are_usable() {
        for source in [Source::GitHub] {
            let history = list(source).unwrap();
            let first = history.first().expect("no eligible versions");
            let tag = first.release_url.rsplit('/').next().unwrap();
            let exact = release(source, Some(&tag)).unwrap();
            assert_eq!(first.asset_url, exact.asset_url);
            assert_eq!(first.checksums_url, exact.checksums_url);
            assert_eq!(first.asset_size, exact.asset_size);
            println!("{source:?}: {} releases through {tag}", history.len());
        }
    }
}
