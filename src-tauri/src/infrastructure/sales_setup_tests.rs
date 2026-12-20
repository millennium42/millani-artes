use super::sales_setup::parse_due_at_ms;
use super::sales_setup::{
    add_free_sale_item_from_request_for, add_product_sale_item_from_request_for,
    finalize_sale_from_request_for, initialize_sale_store_at, list_sales_catalog_for,
    remove_sale_item_from_request_for, SaleSetupState,
};
use crate::infrastructure::AppDatabaseWriteLock;
use millani_artes::database;
use rusqlite::params;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

static NEXT_DIRECTORY: AtomicU64 = AtomicU64::new(1);

struct TestDirectory(PathBuf);

impl TestDirectory {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "millani-ui010-{}-{}",
            std::process::id(),
            NEXT_DIRECTORY.fetch_add(1, Ordering::Relaxed)
        ));
        assert!(!path.exists(), "UI010_TEST_DIRECTORY_ALREADY_EXISTS");
        std::fs::create_dir(&path).expect("UI010_TEST_DIRECTORY_CREATE_FAILED");
        Self(path)
    }

    fn data_path(&self) -> PathBuf {
        self.0.join("app-data")
    }
}

impl Drop for TestDirectory {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn setup() -> (TestDirectory, PathBuf, SaleSetupState) {
    let directory = TestDirectory::new();
    let data_path = directory.data_path();
    let store = initialize_sale_store_at(&data_path).expect("UI010_DB_INIT_FAILED");
    let state = SaleSetupState::new(store, data_path.clone());
    (directory, data_path, state)
}

fn item_body(
    product_id: [u8; 16],
    sale_id: Option<[u8; 16]>,
    quantity: &str,
    unit_price_cents: &str,
) -> tauri::ipc::InvokeBody {
    let mut body = tauri::ipc::InvokeBody::Json(Default::default());
    let tauri::ipc::InvokeBody::Json(arguments) = &mut body else {
        unreachable!("UI010_JSON_BODY_EXPECTED");
    };
    arguments["saleId"] = sale_id.map(|id| id.to_vec().into()).unwrap_or_default();
    arguments["productId"] = product_id.to_vec().into();
    arguments["quantity"] = quantity.into();
    arguments["unitPriceCents"] = unit_price_cents.into();
    arguments["discountKind"] = "amount".into();
    arguments["discountValue"] = "0".into();
    body
}

fn free_item_body(sale_id: [u8; 16]) -> tauri::ipc::InvokeBody {
    let mut body = tauri::ipc::InvokeBody::Json(Default::default());
    let tauri::ipc::InvokeBody::Json(arguments) = &mut body else {
        unreachable!("UI010_JSON_BODY_EXPECTED");
    };
    arguments["saleId"] = sale_id.to_vec().into();
    arguments["description"] = "Embalagem".into();
    arguments["quantity"] = "1".into();
    arguments["unitPriceCents"] = "500".into();
    arguments["discountKind"] = "amount".into();
    arguments["discountValue"] = "0".into();
    body
}

fn remove_body(sale_id: [u8; 16], item_id: [u8; 16]) -> tauri::ipc::InvokeBody {
    let mut body = tauri::ipc::InvokeBody::Json(Default::default());
    let tauri::ipc::InvokeBody::Json(arguments) = &mut body else {
        unreachable!("UI010_JSON_BODY_EXPECTED");
    };
    arguments["saleId"] = sale_id.to_vec().into();
    arguments["itemId"] = item_id.to_vec().into();
    body
}

fn finalize_body(
    sale_id: [u8; 16],
    account_id: [u8; 16],
    customer_id: [u8; 16],
) -> tauri::ipc::InvokeBody {
    let mut payment_body = tauri::ipc::InvokeBody::Json(Default::default());
    let tauri::ipc::InvokeBody::Json(payment) = &mut payment_body else {
        unreachable!("UI010_JSON_BODY_EXPECTED");
    };
    payment["accountId"] = account_id.to_vec().into();
    payment["amountCents"] = "1000".into();
    payment["context"] = "home".into();
    let tauri::ipc::InvokeBody::Json(payment) = payment_body else {
        unreachable!("UI010_JSON_BODY_EXPECTED");
    };
    let mut body = tauri::ipc::InvokeBody::Json(Default::default());
    let tauri::ipc::InvokeBody::Json(arguments) = &mut body else {
        unreachable!("UI010_JSON_BODY_EXPECTED");
    };
    arguments["saleId"] = sale_id.to_vec().into();
    arguments["payments"] = vec![payment].into();
    let mut pending_body = tauri::ipc::InvokeBody::Json(Default::default());
    let tauri::ipc::InvokeBody::Json(pending) = &mut pending_body else {
        unreachable!("UI010_JSON_BODY_EXPECTED");
    };
    pending["customerId"] = customer_id.to_vec().into();
    pending["dueDate"] = "2024-02-29".into();
    let tauri::ipc::InvokeBody::Json(pending) = pending_body else {
        unreachable!("UI010_JSON_BODY_EXPECTED");
    };
    arguments["pending"] = pending;
    body
}

#[test]
fn sale_due_date_uses_end_of_day_in_fixed_brasilia_offset() {
    assert_eq!(parse_due_at_ms("1970-01-01"), Ok(97_199_000));
    assert_eq!(parse_due_at_ms("2024-02-29"), Ok(1_709_261_999_000));
}

#[test]
fn sale_due_date_rejects_invalid_calendar_and_format() {
    for value in [
        "2023-02-29",
        "2024-13-01",
        "2024-04-31",
        "2024-2-01",
        "2024-01-01T00:00:00Z",
        "２０２４-01-01",
    ] {
        assert_eq!(parse_due_at_ms(value), Err("SALE_INVALID"));
    }
}

#[test]
fn sale_commands_complete_product_free_item_payment_and_pending_balance() {
    let (_directory, data_path, state) = setup();
    let product_id = [1_u8; 16];
    let customer_id = [2_u8; 16];
    let account_id = [3_u8; 16];
    let connection = database::open_database(&data_path.join("millani-artes.sqlite3"))
        .expect("UI010_DB_OPEN_FAILED");
    connection
        .execute(
            "INSERT INTO main.products(id,name,description,suggested_price_cents,is_active) VALUES(?1,'Caneca','Caneca azul',1500,1)",
            params![product_id.as_slice()],
        )
        .expect("UI010_PRODUCT_FIXTURE_FAILED");
    connection
        .execute(
            "INSERT INTO main.customers(id,name,phone) VALUES(?1,'Cliente teste',NULL)",
            params![customer_id.as_slice()],
        )
        .expect("UI010_CUSTOMER_FIXTURE_FAILED");
    connection
        .execute(
            "INSERT INTO main.accounts(id,name,account_type,initial_balance_cents) VALUES(?1,'Caixa','cash',0)",
            params![account_id.as_slice()],
        )
        .expect("UI010_ACCOUNT_FIXTURE_FAILED");
    drop(connection);

    let (products, customers) = list_sales_catalog_for(&state).expect("UI010_CATALOG_FAILED");
    assert_eq!(products.len(), 1);
    assert_eq!(products[0].0, product_id);
    assert_eq!(products[0].1, "Caneca");
    assert_eq!(products[0].3, "1500");
    assert_eq!(customers, vec![(customer_id, "Cliente teste".to_owned())]);

    let write_lock = AppDatabaseWriteLock::default();
    let (sale_id, product_item) = add_product_sale_item_from_request_for(
        &state,
        &write_lock,
        &item_body(product_id, None, "2", "1500"),
    )
    .expect("UI010_PRODUCT_ITEM_FAILED");
    assert_eq!(product_item.1, Some(product_id));
    assert_eq!(product_item.2, "Caneca azul");
    assert_eq!(product_item.6, "3000");

    let (same_sale_id, free_item) =
        add_free_sale_item_from_request_for(&state, &write_lock, &free_item_body(sale_id))
            .expect("UI010_FREE_ITEM_FAILED");
    assert_eq!(same_sale_id, sale_id);
    assert_eq!(free_item.1, None);
    assert_eq!(free_item.2, "Embalagem");
    remove_sale_item_from_request_for(&state, &write_lock, &remove_body(sale_id, free_item.0))
        .expect("UI010_ITEM_REMOVE_FAILED");

    let finalize_request = finalize_body(sale_id, account_id, customer_id);
    assert_eq!(
        finalize_sale_from_request_for(&state, &write_lock, &finalize_request)
            .expect("UI010_FINALIZE_FAILED"),
        (
            sale_id,
            "3000".to_owned(),
            "1000".to_owned(),
            "2000".to_owned()
        )
    );
    assert_eq!(
        finalize_sale_from_request_for(&state, &write_lock, &finalize_request),
        Err("SALE_NOT_OPEN")
    );

    let connection = database::open_database(&data_path.join("millani-artes.sqlite3"))
        .expect("UI010_DB_REOPEN_FAILED");
    let sale_status: String = connection
        .query_row(
            "SELECT status FROM main.sales WHERE id=?1",
            params![sale_id.as_slice()],
            |row| row.get(0),
        )
        .expect("UI010_SALE_READ_FAILED");
    let snapshot: (String, i64, i64, i64) = connection
        .query_row(
            "SELECT description,quantity,unit_price_cents,total_cents FROM main.sale_items WHERE sale_id=?1",
            params![sale_id.as_slice()],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .expect("UI010_SNAPSHOT_READ_FAILED");
    let receivable: (i64, Vec<u8>, i64) = connection
        .query_row(
            "SELECT amount_cents,customer_id,due_at_ms FROM main.receivables WHERE sale_id=?1",
            params![sale_id.as_slice()],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .expect("UI010_RECEIVABLE_READ_FAILED");
    let movement: (i64, String, Vec<u8>) = connection
        .query_row(
            "SELECT amount_cents,context,account_id FROM main.movements WHERE kind='entry'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .expect("UI010_MOVEMENT_READ_FAILED");
    let audit_count: i64 = connection
        .query_row("SELECT COUNT(*) FROM main.audit_event", [], |row| {
            row.get(0)
        })
        .expect("UI010_AUDIT_READ_FAILED");
    let persisted_counts: (i64, i64, i64, i64) = connection
        .query_row(
            "SELECT (SELECT COUNT(*) FROM main.sales WHERE id=?1 AND status='finalized'),(SELECT COUNT(*) FROM main.receivables WHERE sale_id=?1),(SELECT COUNT(*) FROM main.movements),(SELECT COUNT(*) FROM main.audit_event)",
            params![sale_id.as_slice()],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .expect("UI010_RETRY_COUNTS_READ_FAILED");
    assert_eq!(sale_status, "finalized");
    assert_eq!(snapshot, ("Caneca azul".to_owned(), 2, 1500, 3000));
    assert_eq!(receivable, (2000, customer_id.to_vec(), 1_709_261_999_000));
    assert_eq!(movement, (1000, "home".to_owned(), account_id.to_vec()));
    assert_eq!(audit_count, 6);
    assert_eq!(persisted_counts, (1, 1, 1, 6));
}

#[test]
fn malformed_sale_mutation_payloads_do_not_write() {
    let (_directory, data_path, state) = setup();
    let write_lock = AppDatabaseWriteLock::default();
    let with_unknown_field = |mut body: tauri::ipc::InvokeBody| {
        if let tauri::ipc::InvokeBody::Json(arguments) = &mut body {
            arguments["unexpected"] = "rejected".into();
        }
        body
    };
    assert_eq!(
        add_product_sale_item_from_request_for(
            &state,
            &write_lock,
            &with_unknown_field(item_body([1_u8; 16], None, "1", "100")),
        ),
        Err("SALE_INVALID")
    );
    assert_eq!(
        add_free_sale_item_from_request_for(
            &state,
            &write_lock,
            &with_unknown_field(free_item_body([1_u8; 16])),
        ),
        Err("SALE_INVALID")
    );
    assert_eq!(
        remove_sale_item_from_request_for(
            &state,
            &write_lock,
            &with_unknown_field(remove_body([1_u8; 16], [2_u8; 16])),
        ),
        Err("SALE_INVALID")
    );
    assert_eq!(
        finalize_sale_from_request_for(
            &state,
            &write_lock,
            &with_unknown_field(finalize_body([1_u8; 16], [2_u8; 16], [3_u8; 16])),
        ),
        Err("SALE_INVALID")
    );

    let mut body = finalize_body([1_u8; 16], [2_u8; 16], [3_u8; 16]);
    if let tauri::ipc::InvokeBody::Json(arguments) = &mut body {
        arguments["payments"][0]["unexpected"] = "rejected".into();
    }
    assert_eq!(
        finalize_sale_from_request_for(&state, &write_lock, &body),
        Err("SALE_INVALID")
    );

    let mut body = finalize_body([1_u8; 16], [2_u8; 16], [3_u8; 16]);
    if let tauri::ipc::InvokeBody::Json(arguments) = &mut body {
        arguments["pending"]["unexpected"] = "rejected".into();
    }
    assert_eq!(
        finalize_sale_from_request_for(&state, &write_lock, &body),
        Err("SALE_INVALID")
    );
    let connection = database::open_database(&data_path.join("millani-artes.sqlite3"))
        .expect("UI010_DB_REOPEN_FAILED");
    let counts: (i64, i64, i64, i64, i64) = connection
        .query_row(
            "SELECT (SELECT COUNT(*) FROM main.sales),(SELECT COUNT(*) FROM main.sale_items),(SELECT COUNT(*) FROM main.receivables),(SELECT COUNT(*) FROM main.movements),(SELECT COUNT(*) FROM main.audit_event)",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)),
        )
        .expect("UI010_COUNTS_READ_FAILED");
    assert_eq!(counts, (0, 0, 0, 0, 0));
}
