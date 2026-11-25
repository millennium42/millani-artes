use millani_artes::application::add_free_item::{
    add_free_item as add_free_item_use_case, FreeItemInput,
};
use millani_artes::application::add_product_item::{
    add_product_item as add_product_item_use_case, read_sale as read_sale_use_case,
    ProductItemInput, SaleError,
};
use millani_artes::application::finalize_sale::{
    finalize_sale as finalize_sale_use_case, FinalizeSaleInput, PendingSaleTerms,
};
use millani_artes::application::list_sale_catalog::{
    list_sale_catalog as list_sale_catalog_use_case, ListSaleCatalogError, SaleCatalog,
};
use millani_artes::application::remove_sale_item::{
    remove_sale_item as remove_sale_item_use_case, RemoveSaleItemInput,
};
use millani_artes::domain::{Context, DiscountInput, Sale, SaleStatus};
use millani_artes::infrastructure::sales::AdapterSqliteSaleStore;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub(crate) struct SaleSetupState {
    store: Mutex<AdapterSqliteSaleStore>,
    app_data_dir: PathBuf,
}

impl SaleSetupState {
    pub(crate) fn new(store: AdapterSqliteSaleStore, app_data_dir: PathBuf) -> Self {
        Self {
            store: Mutex::new(store),
            app_data_dir,
        }
    }

    fn recover(&self, store: &mut AdapterSqliteSaleStore) {
        if let Ok(recovered) = initialize_sale_store_at(&self.app_data_dir) {
            *store = recovered;
        }
    }
}

pub(crate) fn initialize_sale_store_at(
    app_data_dir: &Path,
) -> Result<AdapterSqliteSaleStore, super::account_setup::StartupError> {
    super::account_setup::initialize_database_at(app_data_dir).map(AdapterSqliteSaleStore::new)
}

fn sale_error_code(error: &SaleError) -> &'static str {
    match error {
        SaleError::SaleNotFound => "SALE_NOT_FOUND",
        SaleError::SaleNotOpen => "SALE_NOT_OPEN",
        SaleError::SaleItemNotFound => "SALE_ITEM_NOT_FOUND",
        SaleError::ProductNotFound => "SALE_PRODUCT_NOT_FOUND",
        SaleError::InvalidItem | SaleError::InvalidSale | SaleError::EmptySale => {
            "SALE_ITEM_INVALID"
        }
        SaleError::InvalidPayment | SaleError::PaymentExceedsTotal => "SALE_PAYMENT_INVALID",
        SaleError::PendingTermsRequired | SaleError::PendingTermsUnexpected => {
            "SALE_PENDING_TERMS_INVALID"
        }
        SaleError::PositionExhausted
        | SaleError::IdGenerationFailed
        | SaleError::ClockFailed
        | SaleError::StoreFailed => "SALE_OPERATION_FAILED",
    }
}

type ProductOptionWire = (Vec<u8>, String, String, String);
type CustomerOptionWire = (Vec<u8>, String);
type SaleItemWire = (
    Vec<u8>,
    Option<Vec<u8>>,
    String,
    String,
    String,
    String,
    String,
);
type SaleWire = (Vec<u8>, String, Vec<SaleItemWire>);
type FinalizedSaleWire = (Vec<u8>, String, String, String);

macro_rules! exact_request_object {
    ($body:expr, [$($key:literal),+ $(,)?]) => {{
        let tauri::ipc::InvokeBody::Json(value) = $body else {
            return Err("SALE_INVALID");
        };
        let object = value.as_object().ok_or("SALE_INVALID")?;
        let expected = [$($key),+];
        if object.len() != expected.len() || expected.iter().any(|key| !object.contains_key(*key)) {
            return Err("SALE_INVALID");
        }
        value
    }};
}

macro_rules! parse_id {
    ($value:expr) => {{
        let values = ($value).as_array().ok_or("SALE_INVALID")?;
        if values.len() != 16 {
            return Err("SALE_INVALID");
        }
        let mut id = [0_u8; 16];
        for (byte, value) in id.iter_mut().zip(values) {
            let value = value
                .as_u64()
                .filter(|value| *value <= u64::from(u8::MAX))
                .ok_or("SALE_INVALID")?;
            *byte = value as u8;
        }
        id
    }};
}

macro_rules! parse_optional_id {
    ($value:expr) => {{
        if ($value).is_null() {
            None
        } else {
            Some(parse_id!($value))
        }
    }};
}

macro_rules! parse_i64 {
    ($value:expr, $allow_negative:expr) => {{
        let text = ($value).as_str().ok_or("SALE_INVALID")?;
        let digits = text
            .strip_prefix('-')
            .filter(|_| $allow_negative)
            .unwrap_or(text);
        if digits.is_empty() || !digits.bytes().all(|byte| byte.is_ascii_digit()) {
            return Err("SALE_INVALID");
        }
        let parsed = text.parse::<i64>().map_err(|_| "SALE_INVALID")?;
        if parsed.to_string() != text {
            return Err("SALE_INVALID");
        }
        parsed
    }};
}

macro_rules! parse_discount {
    ($value:expr) => {{
        let object = ($value).as_object().ok_or("SALE_INVALID")?;
        let kind = object
            .get("type")
            .and_then(|value| value.as_str())
            .ok_or("SALE_INVALID")?;
        match kind {
            "amount" if object.len() == 2 && object.contains_key("amountCents") => {
                DiscountInput::AmountCents(parse_i64!(&object["amountCents"], false))
            }
            "percent" if object.len() == 2 && object.contains_key("basisPoints") => {
                DiscountInput::PercentageBasisPoints(parse_i64!(&object["basisPoints"], false))
            }
            _ => return Err("SALE_INVALID"),
        }
    }};
}

macro_rules! parse_context {
    ($value:expr) => {{
        let context = ($value).as_str().ok_or("SALE_INVALID")?;
        Context::try_from(context).map_err(|_| "SALE_INVALID")?
    }};
}

fn catalog_wire(catalog: SaleCatalog) -> (Vec<ProductOptionWire>, Vec<CustomerOptionWire>) {
    let products = catalog
        .products
        .into_iter()
        .map(|product| {
            (
                product.id.to_vec(),
                product.name,
                product.description,
                product.suggested_price_cents.to_string(),
            )
        })
        .collect();
    let customers = catalog
        .customers
        .into_iter()
        .map(|customer| (customer.id.to_vec(), customer.name))
        .collect();
    (products, customers)
}

pub(crate) fn list_sale_catalog_for(
    state: &SaleSetupState,
    write_lock: &super::AppDatabaseWriteLock,
) -> Result<(Vec<ProductOptionWire>, Vec<CustomerOptionWire>), &'static str> {
    let _write_guard = write_lock.lock().map_err(|_| "SALE_CATALOG_FAILED")?;
    let mut store = state.store.lock().map_err(|_| "SALE_CATALOG_FAILED")?;
    match list_sale_catalog_use_case(&*store) {
        Ok(catalog) => Ok(catalog_wire(catalog)),
        Err(ListSaleCatalogError) => {
            state.recover(&mut store);
            Err("SALE_CATALOG_FAILED")
        }
    }
}

fn sale_wire(sale: Sale) -> SaleWire {
    let status = match sale.status {
        SaleStatus::Open => "open",
        SaleStatus::Finalized => "finalized",
        SaleStatus::Cancelled => "cancelled",
    }
    .to_owned();
    let items = sale
        .items
        .into_iter()
        .map(|item| {
            (
                item.id.to_vec(),
                item.product_id.map(|id| id.to_vec()),
                item.description,
                item.quantity.to_string(),
                item.unit_price_cents.to_string(),
                item.discount_cents.to_string(),
                item.total_cents.to_string(),
            )
        })
        .collect();
    (sale.id.to_vec(), status, items)
}

pub(crate) fn read_sale_for(
    state: &SaleSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    sale_id: [u8; 16],
) -> Result<Option<SaleWire>, &'static str> {
    let _write_guard = write_lock.lock().map_err(|_| "SALE_READ_FAILED")?;
    let mut store = state.store.lock().map_err(|_| "SALE_READ_FAILED")?;
    match read_sale_use_case(&mut *store, sale_id) {
        Ok(sale) => Ok(sale.map(sale_wire)),
        Err(error) => {
            if error == SaleError::StoreFailed {
                state.recover(&mut store);
            }
            Err(sale_error_code(&error))
        }
    }
}

pub(crate) fn add_product_sale_item_for(
    state: &SaleSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    input: ProductItemInput,
) -> Result<Vec<u8>, &'static str> {
    let _write_guard = write_lock.lock().map_err(|_| "SALE_OPERATION_FAILED")?;
    let mut store = state.store.lock().map_err(|_| "SALE_OPERATION_FAILED")?;
    match add_product_item_use_case(
        input,
        &mut super::account_setup::SystemUuidGenerator,
        &super::account_setup::SystemClock,
        &mut *store,
    ) {
        Ok(added) => Ok(added.sale_id.to_vec()),
        Err(error) => {
            if error == SaleError::StoreFailed {
                state.recover(&mut store);
            }
            Err(sale_error_code(&error))
        }
    }
}

pub(crate) fn add_free_sale_item_for(
    state: &SaleSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    input: FreeItemInput,
) -> Result<Vec<u8>, &'static str> {
    let _write_guard = write_lock.lock().map_err(|_| "SALE_OPERATION_FAILED")?;
    let mut store = state.store.lock().map_err(|_| "SALE_OPERATION_FAILED")?;
    match add_free_item_use_case(
        input,
        &mut super::account_setup::SystemUuidGenerator,
        &super::account_setup::SystemClock,
        &mut *store,
    ) {
        Ok(added) => Ok(added.sale_id.to_vec()),
        Err(error) => {
            if error == SaleError::StoreFailed {
                state.recover(&mut store);
            }
            Err(sale_error_code(&error))
        }
    }
}

pub(crate) fn remove_sale_item_for(
    state: &SaleSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    input: RemoveSaleItemInput,
) -> Result<(), &'static str> {
    let _write_guard = write_lock.lock().map_err(|_| "SALE_OPERATION_FAILED")?;
    let mut store = state.store.lock().map_err(|_| "SALE_OPERATION_FAILED")?;
    match remove_sale_item_use_case(
        input,
        &mut super::account_setup::SystemUuidGenerator,
        &super::account_setup::SystemClock,
        &mut *store,
    ) {
        Ok(()) => Ok(()),
        Err(error) => {
            if error == SaleError::StoreFailed {
                state.recover(&mut store);
            }
            Err(sale_error_code(&error))
        }
    }
}

pub(crate) fn finalize_sale_for(
    state: &SaleSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    input: FinalizeSaleInput,
) -> Result<FinalizedSaleWire, &'static str> {
    let _write_guard = write_lock.lock().map_err(|_| "SALE_OPERATION_FAILED")?;
    let mut store = state.store.lock().map_err(|_| "SALE_OPERATION_FAILED")?;
    match finalize_sale_use_case(
        input,
        &mut super::account_setup::SystemUuidGenerator,
        &super::account_setup::SystemClock,
        &mut *store,
    ) {
        Ok(finalized) => Ok((
            finalized.sale_id.to_vec(),
            finalized.total_cents.to_string(),
            finalized.paid_cents.to_string(),
            finalized.pending_cents.to_string(),
        )),
        Err(error) => {
            if error == SaleError::StoreFailed {
                state.recover(&mut store);
            }
            Err(sale_error_code(&error))
        }
    }
}

fn parse_product_item(body: &tauri::ipc::InvokeBody) -> Result<ProductItemInput, &'static str> {
    let value = exact_request_object!(
        body,
        [
            "saleId",
            "productId",
            "quantity",
            "unitPriceCents",
            "discount"
        ]
    );
    Ok(ProductItemInput {
        sale_id: parse_optional_id!(&value["saleId"]),
        product_id: parse_id!(&value["productId"]),
        quantity: parse_i64!(&value["quantity"], false),
        unit_price_cents: parse_i64!(&value["unitPriceCents"], false),
        discount: parse_discount!(&value["discount"]),
    })
}

fn parse_free_item(body: &tauri::ipc::InvokeBody) -> Result<FreeItemInput, &'static str> {
    let value = exact_request_object!(
        body,
        [
            "saleId",
            "description",
            "quantity",
            "unitPriceCents",
            "discount"
        ]
    );
    Ok(FreeItemInput {
        sale_id: parse_optional_id!(&value["saleId"]),
        description: value["description"]
            .as_str()
            .ok_or("SALE_INVALID")?
            .to_owned(),
        quantity: parse_i64!(&value["quantity"], false),
        unit_price_cents: parse_i64!(&value["unitPriceCents"], false),
        discount: parse_discount!(&value["discount"]),
    })
}

fn parse_sale_id_body(body: &tauri::ipc::InvokeBody) -> Result<[u8; 16], &'static str> {
    let value = exact_request_object!(body, ["saleId"]);
    Ok(parse_id!(&value["saleId"]))
}

fn parse_remove_item(body: &tauri::ipc::InvokeBody) -> Result<RemoveSaleItemInput, &'static str> {
    let value = exact_request_object!(body, ["saleId", "itemId"]);
    Ok(RemoveSaleItemInput {
        sale_id: parse_id!(&value["saleId"]),
        item_id: parse_id!(&value["itemId"]),
    })
}

fn parse_finalize_sale(body: &tauri::ipc::InvokeBody) -> Result<FinalizeSaleInput, &'static str> {
    let value = exact_request_object!(body, ["saleId", "payments", "pending"]);
    let payments = value["payments"]
        .as_array()
        .ok_or("SALE_INVALID")?
        .iter()
        .map(|payment| {
            let object = payment.as_object().ok_or("SALE_INVALID")?;
            if object.len() != 3
                || !object.contains_key("accountId")
                || !object.contains_key("amountCents")
                || !object.contains_key("context")
            {
                return Err("SALE_INVALID");
            }
            Ok(millani_artes::domain::SalePayment {
                account_id: parse_id!(&object["accountId"]),
                amount_cents: parse_i64!(&object["amountCents"], false),
                context: parse_context!(&object["context"]),
            })
        })
        .collect::<Result<Vec<_>, &'static str>>()?;
    let pending = if value["pending"].is_null() {
        None
    } else {
        let object = value["pending"].as_object().ok_or("SALE_INVALID")?;
        if object.len() != 2
            || !object.contains_key("customerId")
            || !object.contains_key("dueAtMs")
        {
            return Err("SALE_INVALID");
        }
        Some(PendingSaleTerms {
            customer_id: parse_id!(&object["customerId"]),
            due_at_ms: parse_i64!(&object["dueAtMs"], true),
        })
    };
    Ok(FinalizeSaleInput {
        sale_id: parse_id!(&value["saleId"]),
        payments,
        pending,
    })
}

#[tauri::command]
pub(crate) fn list_sale_catalog(
    state: tauri::State<'_, SaleSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
) -> Result<(Vec<ProductOptionWire>, Vec<CustomerOptionWire>), String> {
    list_sale_catalog_for(&state, &write_lock).map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn add_product_sale_item(
    state: tauri::State<'_, SaleSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<Vec<u8>, String> {
    let input = parse_product_item(request.body()).map_err(str::to_owned)?;
    add_product_sale_item_for(&state, &write_lock, input).map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn add_free_sale_item(
    state: tauri::State<'_, SaleSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<Vec<u8>, String> {
    let input = parse_free_item(request.body()).map_err(str::to_owned)?;
    add_free_sale_item_for(&state, &write_lock, input).map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn read_sale(
    state: tauri::State<'_, SaleSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<Option<SaleWire>, String> {
    let sale_id = parse_sale_id_body(request.body()).map_err(str::to_owned)?;
    read_sale_for(&state, &write_lock, sale_id).map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn remove_sale_item(
    state: tauri::State<'_, SaleSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let input = parse_remove_item(request.body()).map_err(str::to_owned)?;
    remove_sale_item_for(&state, &write_lock, input).map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn finalize_sale(
    state: tauri::State<'_, SaleSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<FinalizedSaleWire, String> {
    let input = parse_finalize_sale(request.body()).map_err(str::to_owned)?;
    finalize_sale_for(&state, &write_lock, input).map_err(str::to_owned)
}

#[cfg(test)]
#[path = "sale_setup_tests.rs"]
mod tests;
