use std::collections::BTreeMap;
use tauri::ipc::Origin;
use tauri::utils::acl::{
    capability::{Capability, PermissionEntry},
    get_capabilities,
};

#[test]
fn unselected_capability_cannot_grant_commands() {
    let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let extra = Capability {
        identifier: "unselected-file".into(),
        description: "Synthetic regression fixture; never selected".into(),
        local: true,
        remote: None,
        windows: vec!["main".into()],
        webviews: vec![],
        permissions: vec![PermissionEntry::PermissionRef(
            String::from("core:window:allow-set-title")
                .try_into()
                .unwrap(),
        )],
        platforms: None,
    };
    let files = BTreeMap::from([(extra.identifier.clone(), extra)]);
    let selected = get_capabilities(context.config(), files, None).unwrap();
    assert!(
        !selected.contains_key("unselected-file"),
        "An unselected capability file must not grant commands"
    );
    assert_eq!(selected.len(), 1);
    let selected_capability = selected.get("main-local-deny").unwrap();
    assert!(selected_capability.local);
    assert!(selected_capability.remote.is_none());
    assert!(selected_capability.windows.is_empty());
    assert_eq!(selected_capability.webviews, ["main"]);
    let mut permissions: Vec<_> = selected_capability
        .permissions
        .iter()
        .map(|permission| {
            let identifier = permission.identifier();
            assert_eq!(identifier.get_prefix(), None);
            identifier.get_base().to_owned()
        })
        .collect();
    permissions.sort();
    assert_eq!(
        permissions,
        vec![
            "allow-add-free-sale-item".to_owned(),
            "allow-add-product-sale-item".to_owned(),
            "allow-cancel-paid-sale".to_owned(),
            "allow-create-account".to_owned(),
            "allow-create-category".to_owned(),
            "allow-create-customer".to_owned(),
            "allow-create-entry".to_owned(),
            "allow-create-exit".to_owned(),
            "allow-create-fixed-recurrence".to_owned(),
            "allow-create-product".to_owned(),
            "allow-create-transfer".to_owned(),
            "allow-create-variable-recurrence".to_owned(),
            "allow-finalize-sale".to_owned(),
            "allow-generate-fixed-obligation".to_owned(),
            "allow-generate-variable-obligation".to_owned(),
            "allow-list-accounts".to_owned(),
            "allow-list-open-receivables".to_owned(),
            "allow-list-recurrence-period".to_owned(),
            "allow-list-returnable-sales".to_owned(),
            "allow-list-sale-catalog".to_owned(),
            "allow-mark-obligation-overdue".to_owned(),
            "allow-pay-recurrence".to_owned(),
            "allow-preview-sale-cancellation".to_owned(),
            "allow-read-dashboard-snapshot".to_owned(),
            "allow-read-sale".to_owned(),
            "allow-record-receivable-receipt".to_owned(),
            "allow-record-sale-refund".to_owned(),
            "allow-record-sale-return".to_owned(),
            "allow-remove-sale-item".to_owned(),
            "allow-supply-obligation-amount".to_owned()
        ]
    );
}

#[test]
fn create_account_command_is_limited_to_the_local_main_webview() {
    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    assert_eq!(context.config().app.windows.len(), 1);
    assert_eq!(context.config().app.windows[0].label, "main");
    let authority = context.runtime_authority_mut();
    let remote = Origin::Remote {
        url: "https://example.invalid".parse().unwrap(),
    };

    assert!(authority
        .resolve_access("create_account", "main", "main", &Origin::Local)
        .is_some());
    assert!(authority
        .resolve_access("create_account", "main", "main", &remote)
        .is_none());

    for (window, webview) in [("other", "other"), ("main", "other")] {
        assert!(authority
            .resolve_access("create_account", window, webview, &Origin::Local)
            .is_none());
        assert!(authority
            .resolve_access("create_account", window, webview, &remote)
            .is_none());
    }

    for command in [
        "security_probe_report",
        "list_movements",
        "plugin:fs|read_text_file",
    ] {
        assert!(authority
            .resolve_access(command, "main", "main", &Origin::Local)
            .is_none());
    }
}

#[test]
fn dashboard_read_is_limited_to_the_local_main_webview() {
    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let authority = context.runtime_authority_mut();
    let remote = Origin::Remote {
        url: "https://example.invalid".parse().unwrap(),
    };

    assert!(authority
        .resolve_access("read_dashboard_snapshot", "main", "main", &Origin::Local)
        .is_some());
    assert!(authority
        .resolve_access("read_dashboard_snapshot", "main", "main", &remote)
        .is_none());
    for (window, webview) in [("other", "other"), ("main", "other")] {
        assert!(authority
            .resolve_access("read_dashboard_snapshot", window, webview, &Origin::Local)
            .is_none());
        assert!(authority
            .resolve_access("read_dashboard_snapshot", window, webview, &remote)
            .is_none());
    }
    for command in ["list_movements", "plugin:fs|read_text_file"] {
        assert!(authority
            .resolve_access(command, "main", "main", &Origin::Local)
            .is_none());
    }
}

#[test]
fn recurrence_commands_are_limited_to_the_local_main_webview() {
    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let authority = context.runtime_authority_mut();
    let remote = Origin::Remote {
        url: "https://example.invalid".parse().unwrap(),
    };
    for command in [
        "list_recurrence_period",
        "create_fixed_recurrence",
        "create_variable_recurrence",
        "generate_fixed_obligation",
        "generate_variable_obligation",
        "supply_obligation_amount",
        "mark_obligation_overdue",
        "pay_recurrence",
    ] {
        assert!(
            authority
                .resolve_access(command, "main", "main", &Origin::Local)
                .is_some(),
            "RECURRENCE_LOCAL_COMMAND_DENIED: {command}"
        );
        assert!(
            authority
                .resolve_access(command, "main", "main", &remote)
                .is_none(),
            "RECURRENCE_REMOTE_COMMAND_ALLOWED: {command}"
        );
        assert!(
            authority
                .resolve_access(command, "other", "other", &Origin::Local)
                .is_none(),
            "RECURRENCE_OTHER_WEBVIEW_COMMAND_ALLOWED: {command}"
        );
    }
}

#[test]
fn entry_commands_are_limited_to_the_local_main_webview() {
    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    assert_eq!(context.config().app.windows.len(), 1);
    assert_eq!(context.config().app.windows[0].label, "main");
    let authority = context.runtime_authority_mut();
    let remote = Origin::Remote {
        url: "https://example.invalid".parse().unwrap(),
    };

    for command in ["list_accounts", "create_entry"] {
        assert!(authority
            .resolve_access(command, "main", "main", &Origin::Local)
            .is_some());
        assert!(authority
            .resolve_access(command, "main", "main", &remote)
            .is_none());

        for (window, webview) in [("other", "other"), ("main", "other")] {
            assert!(authority
                .resolve_access(command, window, webview, &Origin::Local)
                .is_none());
            assert!(authority
                .resolve_access(command, window, webview, &remote)
                .is_none());
        }
    }

    for command in [
        "list_movements",
        "security_probe_report",
        "plugin:fs|read_text_file",
    ] {
        assert!(authority
            .resolve_access(command, "main", "main", &Origin::Local)
            .is_none());
    }
}

#[test]
fn product_creation_is_limited_to_the_local_main_webview() {
    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    assert_eq!(context.config().app.windows.len(), 1);
    assert_eq!(context.config().app.windows[0].label, "main");
    let authority = context.runtime_authority_mut();
    let remote = Origin::Remote {
        url: "https://example.invalid".parse().unwrap(),
    };

    assert!(authority
        .resolve_access("create_product", "main", "main", &Origin::Local)
        .is_some());
    assert!(authority
        .resolve_access("create_product", "main", "main", &remote)
        .is_none());

    for (window, webview) in [("other", "other"), ("main", "other")] {
        assert!(authority
            .resolve_access("create_product", window, webview, &Origin::Local)
            .is_none());
        assert!(authority
            .resolve_access("create_product", window, webview, &remote)
            .is_none());
    }

    for command in ["create_sale", "plugin:fs|read_text_file"] {
        assert!(authority
            .resolve_access(command, "main", "main", &Origin::Local)
            .is_none());
    }
}

#[test]
fn customer_creation_is_limited_to_the_local_main_webview() {
    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    assert_eq!(context.config().app.windows.len(), 1);
    assert_eq!(context.config().app.windows[0].label, "main");
    let authority = context.runtime_authority_mut();
    let remote = Origin::Remote {
        url: "https://example.invalid".parse().unwrap(),
    };

    assert!(authority
        .resolve_access("create_customer", "main", "main", &Origin::Local)
        .is_some());
    assert!(authority
        .resolve_access("create_customer", "main", "main", &remote)
        .is_none());

    for (window, webview) in [("other", "other"), ("main", "other")] {
        assert!(authority
            .resolve_access("create_customer", window, webview, &Origin::Local)
            .is_none());
        assert!(authority
            .resolve_access("create_customer", window, webview, &remote)
            .is_none());
    }
}

#[test]
fn sale_commands_are_limited_to_the_local_main_webview() {
    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let authority = context.runtime_authority_mut();
    let remote = Origin::Remote {
        url: "https://example.invalid".parse().unwrap(),
    };

    for command in [
        "list_sale_catalog",
        "add_product_sale_item",
        "add_free_sale_item",
        "read_sale",
        "remove_sale_item",
        "finalize_sale",
    ] {
        assert!(authority
            .resolve_access(command, "main", "main", &Origin::Local)
            .is_some());
        assert!(authority
            .resolve_access(command, "main", "main", &remote)
            .is_none());
        for (window, webview) in [("other", "other"), ("main", "other")] {
            assert!(authority
                .resolve_access(command, window, webview, &Origin::Local)
                .is_none());
            assert!(authority
                .resolve_access(command, window, webview, &remote)
                .is_none());
        }
    }
}

#[test]
fn receivable_commands_are_limited_to_the_local_main_webview() {
    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let authority = context.runtime_authority_mut();
    let remote = Origin::Remote {
        url: "https://example.invalid".parse().unwrap(),
    };

    for command in ["list_open_receivables", "record_receivable_receipt"] {
        assert!(authority
            .resolve_access(command, "main", "main", &Origin::Local)
            .is_some());
        assert!(authority
            .resolve_access(command, "main", "main", &remote)
            .is_none());
        for (window, webview) in [("other", "other"), ("main", "other")] {
            assert!(authority
                .resolve_access(command, window, webview, &Origin::Local)
                .is_none());
            assert!(authority
                .resolve_access(command, window, webview, &remote)
                .is_none());
        }
    }
}

#[test]
fn return_and_cancellation_commands_are_limited_to_the_local_main_webview() {
    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let authority = context.runtime_authority_mut();
    let remote = Origin::Remote {
        url: "https://example.invalid".parse().unwrap(),
    };

    for command in [
        "list_returnable_sales",
        "record_sale_return",
        "record_sale_refund",
        "preview_sale_cancellation",
        "cancel_paid_sale",
    ] {
        assert!(authority
            .resolve_access(command, "main", "main", &Origin::Local)
            .is_some());
        assert!(authority
            .resolve_access(command, "main", "main", &remote)
            .is_none());
        for (window, webview) in [("other", "other"), ("main", "other")] {
            assert!(authority
                .resolve_access(command, window, webview, &Origin::Local)
                .is_none());
            assert!(authority
                .resolve_access(command, window, webview, &remote)
                .is_none());
        }
    }
}

#[test]
fn create_category_command_is_limited_to_the_local_main_webview() {
    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let authority = context.runtime_authority_mut();
    let remote = Origin::Remote {
        url: "https://example.invalid".parse().unwrap(),
    };

    assert!(
        authority
            .resolve_access("create_category", "main", "main", &Origin::Local)
            .is_some(),
        "The local main webview must be authorized for create_category"
    );
    assert!(authority
        .resolve_access("create_category", "main", "main", &remote)
        .is_none());

    for (window, webview) in [("other", "other"), ("main", "other")] {
        assert!(authority
            .resolve_access("create_category", window, webview, &Origin::Local)
            .is_none());
        assert!(authority
            .resolve_access("create_category", window, webview, &remote)
            .is_none());
    }

    for command in [
        "list_categories",
        "rename_category",
        "deactivate_category",
        "delete_category",
    ] {
        assert!(authority
            .resolve_access(command, "main", "main", &Origin::Local)
            .is_none());
    }
}

#[test]
fn compiled_authority_denies_ungranted_commands_and_origins() {
    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let authority = context.runtime_authority_mut();
    let origins = [
        Origin::Local,
        Origin::Remote {
            url: "https://example.invalid".parse().unwrap(),
        },
    ];
    for command in [
        "plugin:window|set_title",
        "plugin:event|emit",
        "plugin:shell|execute",
        "plugin:fs|write_text_file",
        "plugin:updater|check",
        "plugin:http|fetch",
        "list_categories",
        "rename_category",
        "deactivate_category",
        "delete_category",
    ] {
        for (window, webview) in [("main", "main"), ("other", "other"), ("main", "other")] {
            for origin in &origins {
                assert!(
                    authority
                        .resolve_access(command, window, webview, origin)
                        .is_none(),
                    "Unexpected grant: {command} / {window} / {webview}"
                );
            }
        }
    }
}

#[test]
fn csp_sources_stay_local_in_production_and_development() {
    let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let security = &context.config().app.security;
    for (dev, csp) in [
        (
            false,
            security.csp.clone().expect("Production CSP required"),
        ),
        (
            true,
            security.dev_csp.clone().expect("Development CSP required"),
        ),
    ] {
        let directives: std::collections::HashMap<
            String,
            tauri::utils::config::CspDirectiveSources,
        > = csp.into();
        assert!(
            directives.contains_key("default-src"),
            "Fallback policy required"
        );
        for (directive, sources) in directives {
            let sources: Vec<String> = sources.into();
            for source in sources {
                let allowed = matches!(source.as_str(), "'self'" | "'none'")
                    || (directive == "img-src" && source == "data:")
                    || (directive == "connect-src"
                        && matches!(source.as_str(), "ipc:" | "http://ipc.localhost"))
                    || (dev && directive == "connect-src" && source == "ws://127.0.0.1:1420")
                    || (dev && directive == "style-src" && source == "'unsafe-inline'");
                assert!(
                    allowed,
                    "Unexpected CSP source: dev={dev} {directive} {source}"
                );
            }
        }
    }
}

#[cfg(windows)]
mod native {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::os::windows::fs::MetadataExt;
    use std::path::Path;
    use std::sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc, Arc,
    };
    use std::time::Duration;
    use tauri::{Listener, Manager};

    fn guard_profile(workspace: &Path, profile: &Path) {
        assert!(workspace.is_absolute() && profile.is_absolute());
        assert_eq!(profile, workspace.join("artifacts/sec001-webview-profile"));
        assert!(!profile.exists(), "Probe profile already exists");
        for ancestor in profile.ancestors() {
            match std::fs::symlink_metadata(ancestor) {
                Ok(metadata) => assert_eq!(
                    metadata.file_attributes() & 0x400,
                    0,
                    "Profile ancestor is a reparse point"
                ),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => panic!("Cannot validate profile ancestor: {error}"),
            }
        }
    }

    #[test]
    fn profile_guard_rejects_a_real_junction_without_writing_outside() {
        let project = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let fixture = project.join("artifacts/sec001-guard-fixture");
        assert!(
            !fixture.exists(),
            "Previous controlled fixture still exists"
        );
        let workspace = fixture.join("workspace");
        let profile = workspace.join("artifacts/sec001-webview-profile");
        guard_profile(&workspace, &profile);
        std::fs::create_dir_all(&workspace).unwrap();
        let target = fixture.join("target");
        std::fs::create_dir(&target).unwrap();
        let sentinel = target.join("sentinel");
        std::fs::write(&sentinel, b"unchanged").unwrap();
        let junction = workspace.join("artifacts");
        let literal = |path: &Path| format!("'{}'", path.display().to_string().replace('\'', "''"));
        let script = format!(
            "New-Item -ItemType Junction -Path {} -Target {} -ErrorAction Stop | Out-Null",
            literal(&junction),
            literal(&target)
        );
        let status = std::process::Command::new("pwsh")
            .args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .status()
            .unwrap();
        assert!(status.success());
        let denied = std::panic::catch_unwind(|| guard_profile(&workspace, &profile));
        assert!(denied.is_err());
        assert_eq!(std::fs::read(&sentinel).unwrap(), b"unchanged");
        assert!(!target.join("sec001-webview-profile").exists());
        // Remove the junction itself, then only the owned non-recursive entries.
        std::fs::remove_dir(&junction).unwrap();
        std::fs::remove_file(&sentinel).unwrap();
        std::fs::remove_dir(&target).unwrap();
        std::fs::remove_dir(&workspace).unwrap();
        std::fs::remove_dir(&fixture).unwrap();
    }

    #[derive(Debug)]
    struct Outcome {
        brand_loaded: bool,
        title_denied: bool,
        event_denied: bool,
        title_unchanged: bool,
        event_unchanged: bool,
        csp_checks: Vec<String>,
    }

    struct Probe {
        sender: mpsc::Sender<Outcome>,
        event_seen: Arc<AtomicBool>,
        initial_title: String,
    }

    // Test-only reporting endpoint. No invoke_handler exists in the product.
    #[tauri::command]
    fn security_probe_report(
        window: tauri::WebviewWindow,
        state: tauri::State<'_, Probe>,
        brand_loaded: bool,
        title_denied: bool,
        event_denied: bool,
        csp_checks: Vec<String>,
    ) {
        state
            .sender
            .send(Outcome {
                brand_loaded,
                title_denied,
                event_denied,
                title_unchanged: window.title().unwrap() == state.initial_title,
                event_unchanged: !state.event_seen.load(Ordering::SeqCst),
                csp_checks,
            })
            .unwrap();
    }

    #[test]
    #[ignore = "Windows/WebView2, built frontend and tauri/custom-protocol required"]
    fn local_page_works_and_denied_ipc_has_no_effect() {
        assert!(!tauri::is_dev(), "Production CSP requires custom-protocol");
        let profile = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join("artifacts/sec001-webview-profile");
        guard_profile(
            Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap(),
            &profile,
        );
        // Controlled cross-origin sink; no external host or new HTTP dependency.
        let sink = TcpListener::bind("127.0.0.1:0").unwrap();
        let remote = format!("http://{}", sink.local_addr().unwrap());
        sink.set_nonblocking(true).unwrap();
        let requests = Arc::new(AtomicUsize::new(0));
        let observed_requests = requests.clone();
        let stop = Arc::new(AtomicBool::new(false));
        let stop_sink = stop.clone();
        let sink_thread = std::thread::spawn(move || {
            let mut connections = 0;
            while !stop_sink.load(Ordering::SeqCst) {
                match sink.accept() {
                    Ok((mut stream, _)) => {
                        connections += 1;
                        stream.set_nonblocking(false).unwrap();
                        stream
                            .set_read_timeout(Some(Duration::from_secs(1)))
                            .unwrap();
                        // WebView2 may preconnect without sending an HTTP request.
                        match stream.read(&mut [0; 1024]) {
                            Ok(0) => {}
                            Ok(_) => {
                                observed_requests.fetch_add(1, Ordering::SeqCst);
                                stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n").unwrap();
                            }
                            Err(error)
                                if matches!(
                                    error.kind(),
                                    std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
                                ) => {}
                            Err(error) => panic!("Cannot read CSP sink: {error}"),
                        }
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(10))
                    }
                    Err(error) => panic!("CSP sink failed: {error}"),
                }
            }
            connections
        });
        let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
        let windows = std::mem::take(&mut context.config_mut().app.windows);
        assert_eq!(windows.len(), 1);
        let config = windows.into_iter().next().unwrap();
        assert_eq!(config.label, "main");
        let (sender, receiver) = mpsc::channel();
        let event_seen = Arc::new(AtomicBool::new(false));
        let listener_seen = event_seen.clone();
        let once = AtomicBool::new(false);
        let app = tauri::Builder::default()
            .any_thread()
            .manage(Probe {
                sender,
                event_seen,
                initial_title: config.title.clone(),
            })
            .invoke_handler(tauri::generate_handler![security_probe_report])
            .setup(move |app| {
                app.add_capability(
                    tauri::ipc::CapabilityBuilder::new("ui003-native-probe")
                        .local(true)
                        .webview("main")
                        .permission("allow-security-probe-report"),
                )?;
                app.listen("sec-001-probe", move |_| {
                    listener_seen.store(true, Ordering::SeqCst);
                });
                tauri::WebviewWindowBuilder::from_config(app, &config)?
                    .visible(false)
                    .skip_taskbar(true)
                    .data_directory(profile)
                    .build()?;
                Ok(())
            })
            .on_page_load(move |webview, payload| {
                if payload.event() == tauri::webview::PageLoadEvent::Finished
                    && payload.url().host_str() == Some("tauri.localhost")
                    && !once.swap(true, Ordering::SeqCst)
                {
                    webview
                        .eval(
                            r#"(async () => {
                              await new Promise(resolve => setTimeout(resolve, 100));
                              const remote = "__REMOTE__";
                              const blocked = new Set();
                              let complete;
                              const violations = new Promise(resolve => { complete = resolve; });
                              document.addEventListener("securitypolicyviolation", event => {
                                if (event.disposition === "enforce" &&
                                    (event.blockedURI === remote || event.blockedURI.startsWith(remote + "/"))) {
                                  blocked.add(event.effectiveDirective.replace(/-elem$/, ""));
                                  if (blocked.size === 5) complete();
                                }
                              });
                              const localStyle = getComputedStyle(document.documentElement).backgroundColor
                                === "rgb(246, 244, 240)";
                              for (const tag of ["script", "link", "img", "iframe"]) {
                                const element = document.createElement(tag);
                                if (tag === "link") { element.rel = "stylesheet"; element.href = remote + "/style"; }
                                else element.src = remote + "/" + tag;
                                document.body.append(element);
                              }
                              fetch(remote + "/connect").catch(() => {});
                              await Promise.race([violations, new Promise(resolve => setTimeout(resolve, 2000))]);
                              const invoke = window.__TAURI_INTERNALS__.invoke;
                              const denied = async (command, args) => {
                                try { await invoke(command, args); return false; }
                                catch (error) { return /not allowed|not permitted/i.test(String(error)); }
                              };
                              const titleDenied = await denied("plugin:window|set_title",
                                {label: "main", value: "SEC-001 unauthorized"});
                              const eventDenied = await denied("plugin:event|emit",
                                {event: "sec-001-probe", payload: null});
                              await new Promise(resolve => setTimeout(resolve, 100));
                              await invoke("security_probe_report", {
                                brandLoaded: document.querySelector("header")?.textContent.trim() === "Millani Artes",
                                titleDenied, eventDenied,
                                cspChecks: [...blocked, ...(localStyle ? ["local-style"] : [])]
                              });
                            })();"#.replace("__REMOTE__", &remote),
                        )
                        .unwrap();
                }
            })
            .build(context)
            .unwrap();
        let handle = app.handle().clone();
        let result = std::thread::spawn(move || {
            let outcome = receiver.recv_timeout(Duration::from_secs(30));
            handle.exit(0);
            outcome
        });
        assert_eq!(app.run_return(|_, _| {}), 0);
        let result = result.join().unwrap();
        stop.store(true, Ordering::SeqCst);
        let remote_connections = sink_thread.join().unwrap();
        let mut outcome = result.expect("Native security probe timed out");
        outcome.csp_checks.sort();
        let remote_requests = requests.load(Ordering::SeqCst);
        println!(
            "SEC002_CSP: checks={:?} remote_requests={remote_requests} remote_connections={remote_connections}",
            outcome.csp_checks
        );
        assert_eq!(
            outcome.csp_checks,
            [
                "connect-src",
                "frame-src",
                "img-src",
                "local-style",
                "script-src",
                "style-src"
            ]
        );
        assert_eq!(remote_requests, 0, "CSP must stop requests before the sink");
        assert!(
            outcome.brand_loaded
                && outcome.title_denied
                && outcome.event_denied
                && outcome.title_unchanged
                && outcome.event_unchanged,
            "{outcome:?}"
        );
        println!("SEC001_NATIVE: {outcome:?}");
    }
}

#[test]
fn create_exit_command_is_limited_to_the_local_main_webview() {
    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    assert_eq!(context.config().app.windows.len(), 1);
    assert_eq!(context.config().app.windows[0].label, "main");
    let authority = context.runtime_authority_mut();
    let remote = Origin::Remote {
        url: "https://example.invalid".parse().unwrap(),
    };

    assert!(authority
        .resolve_access("create_exit", "main", "main", &Origin::Local)
        .is_some());
    assert!(authority
        .resolve_access("create_exit", "main", "main", &remote)
        .is_none());

    for (window, webview) in [("other", "other"), ("main", "other")] {
        assert!(authority
            .resolve_access("create_exit", window, webview, &Origin::Local)
            .is_none());
        assert!(authority
            .resolve_access("create_exit", window, webview, &remote)
            .is_none());
    }

    for command in [
        "list_movements",
        "security_probe_report",
        "plugin:fs|read_text_file",
    ] {
        assert!(authority
            .resolve_access(command, "main", "main", &Origin::Local)
            .is_none());
    }
}

#[test]
fn create_transfer_command_is_limited_to_the_local_main_webview() {
    let mut context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    assert_eq!(context.config().app.windows.len(), 1);
    assert_eq!(context.config().app.windows[0].label, "main");
    let authority = context.runtime_authority_mut();
    let remote = Origin::Remote {
        url: "https://example.invalid".parse().unwrap(),
    };

    assert!(authority
        .resolve_access("create_transfer", "main", "main", &Origin::Local)
        .is_some());
    assert!(authority
        .resolve_access("create_transfer", "main", "main", &remote)
        .is_none());

    for (window, webview) in [("other", "other"), ("main", "other")] {
        assert!(authority
            .resolve_access("create_transfer", window, webview, &Origin::Local)
            .is_none());
        assert!(authority
            .resolve_access("create_transfer", window, webview, &remote)
            .is_none());
    }

    for command in [
        "list_movements",
        "security_probe_report",
        "plugin:fs|read_text_file",
    ] {
        assert!(authority
            .resolve_access(command, "main", "main", &Origin::Local)
            .is_none());
    }
}
