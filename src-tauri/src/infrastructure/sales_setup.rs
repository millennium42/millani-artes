use millani_artes::application::add_free_item::{add_free_item, FreeItemInput};
use millani_artes::application::add_product_item::{add_product_item, ProductItemInput, SaleError};
use millani_artes::application::finalize_sale::{
    finalize_sale as finalize_sale_use_case, FinalizeSaleInput, PendingSaleTerms,
};
use millani_artes::application::list_sales_catalog::list_sales_catalog as list_sales_catalog_use_case;
use millani_artes::application::remove_sale_item::{
    remove_sale_item as remove_sale_item_use_case, RemoveSaleItemInput,
};
use millani_artes::domain::{Context, DiscountInput, SaleItem, SalePayment};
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

    fn with_store<T>(
        &self,
        operation: impl FnOnce(&mut AdapterSqliteSaleStore) -> Result<T, SaleError>,
    ) -> Result<T, &'static str> {
        let mut store = self.store.lock().map_err(|_| "SALE_OPERATION_FAILED")?;
        let result = operation(&mut store);
        if matches!(&result, Err(SaleError::StoreFailed)) {
            if let Ok(recovered) = initialize_sale_store_at(&self.app_data_dir) {
                *store = recovered;
            }
        }
        result.map_err(sale_error_code)
    }

    fn list_catalog(&self) -> Result<SaleCatalogWire, &'static str> {
        let store = self.store.lock().map_err(|_| "SALE_CATALOG_FAILED")?;
        let (products, customers) =
            list_sales_catalog_use_case(&*store).map_err(|_| "SALE_CATALOG_FAILED")?;
        Ok((
            products
                .into_iter()
                .map(|product| {
                    (
                        product.id,
                        product.name,
                        product.description,
                        product.suggested_price_cents.to_string(),
                    )
                })
                .collect(),
            customers
                .into_iter()
                .map(|customer| (customer.id, customer.name))
                .collect(),
        ))
    }

    fn add_product(&self, request: SaleItemRequest) -> Result<AddedSaleItemWire, &'static str> {
        self.with_store(|store| {
            let mut ids = super::account_setup::SystemUuidGenerator;
            let added = add_product_item(
                ProductItemInput {
                    sale_id: request.sale_id,
                    product_id: request.product_id.ok_or(SaleError::InvalidItem)?,
                    quantity: request.quantity,
                    unit_price_cents: request.unit_price_cents,
                    discount: request.discount,
                },
                &mut ids,
                &super::account_setup::SystemClock,
                store,
            )?;
            Ok((added.sale_id, sale_item_wire(added.item)))
        })
    }

    fn add_free(&self, request: SaleItemRequest) -> Result<AddedSaleItemWire, &'static str> {
        self.with_store(|store| {
            let mut ids = super::account_setup::SystemUuidGenerator;
            let added = add_free_item(
                FreeItemInput {
                    sale_id: request.sale_id,
                    description: request.description.ok_or(SaleError::InvalidItem)?,
                    quantity: request.quantity,
                    unit_price_cents: request.unit_price_cents,
                    discount: request.discount,
                },
                &mut ids,
                &super::account_setup::SystemClock,
                store,
            )?;
            Ok((added.sale_id, sale_item_wire(added.item)))
        })
    }

    fn remove_item(&self, sale_id: [u8; 16], item_id: [u8; 16]) -> Result<(), &'static str> {
        self.with_store(|store| {
            let mut ids = super::account_setup::SystemUuidGenerator;
            remove_sale_item_use_case(
                RemoveSaleItemInput { sale_id, item_id },
                &mut ids,
                &super::account_setup::SystemClock,
                store,
            )
        })
    }

    fn finalize(&self, input: FinalizeSaleInput) -> Result<FinalizedSaleWire, &'static str> {
        self.with_store(|store| {
            let mut ids = super::account_setup::SystemUuidGenerator;
            let result =
                finalize_sale_use_case(input, &mut ids, &super::account_setup::SystemClock, store)?;
            Ok((
                result.sale_id,
                result.total_cents.to_string(),
                result.paid_cents.to_string(),
                result.pending_cents.to_string(),
            ))
        })
    }
}

pub(crate) fn initialize_sale_store_at(
    app_data_dir: &Path,
) -> Result<AdapterSqliteSaleStore, super::account_setup::StartupError> {
    super::account_setup::initialize_database_at(app_data_dir).map(AdapterSqliteSaleStore::new)
}

type ProductWire = ([u8; 16], String, String, String);
type CustomerWire = ([u8; 16], String);
type SaleCatalogWire = (Vec<ProductWire>, Vec<CustomerWire>);
type SaleItemWire = (
    [u8; 16],
    Option<[u8; 16]>,
    String,
    String,
    String,
    String,
    String,
);
type AddedSaleItemWire = ([u8; 16], SaleItemWire);
type FinalizedSaleWire = ([u8; 16], String, String, String);

fn sale_item_wire(item: SaleItem) -> SaleItemWire {
    (
        item.id,
        item.product_id,
        item.description,
        item.quantity.to_string(),
        item.unit_price_cents.to_string(),
        item.discount_cents.to_string(),
        item.total_cents.to_string(),
    )
}

fn sale_error_code(error: SaleError) -> &'static str {
    match error {
        SaleError::ProductNotFound => "SALE_PRODUCT_NOT_FOUND",
        SaleError::SaleNotFound => "SALE_NOT_FOUND",
        SaleError::SaleNotOpen => "SALE_NOT_OPEN",
        SaleError::EmptySale => "SALE_EMPTY",
        SaleError::SaleItemNotFound => "SALE_ITEM_NOT_FOUND",
        SaleError::InvalidItem | SaleError::InvalidSale => "SALE_ITEM_INVALID",
        SaleError::InvalidPayment => "SALE_PAYMENT_INVALID",
        SaleError::PaymentExceedsTotal => "SALE_PAYMENT_EXCEEDS_TOTAL",
        SaleError::PendingTermsRequired => "SALE_PENDING_TERMS_REQUIRED",
        SaleError::PendingTermsUnexpected => "SALE_PENDING_TERMS_UNEXPECTED",
        SaleError::PositionExhausted => "SALE_OPERATION_FAILED",
        SaleError::IdGenerationFailed | SaleError::ClockFailed | SaleError::StoreFailed => {
            "SALE_OPERATION_FAILED"
        }
    }
}

fn parse_canonical_i64(value: &str) -> Result<i64, &'static str> {
    if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err("SALE_INVALID");
    }
    let parsed = value.parse::<i64>().map_err(|_| "SALE_INVALID")?;
    if parsed.to_string() != value {
        return Err("SALE_INVALID");
    }
    Ok(parsed)
}

macro_rules! parse_id {
    ($value:expr) => {{
        let values = $value.as_array().ok_or("SALE_INVALID")?;
        if values.len() != 16 {
            return Err("SALE_INVALID");
        }
        let mut id = [0_u8; 16];
        for (index, value) in values.iter().enumerate() {
            id[index] = value
                .as_u64()
                .and_then(|number| u8::try_from(number).ok())
                .ok_or("SALE_INVALID")?;
        }
        id
    }};
}

struct SaleItemRequest {
    sale_id: Option<[u8; 16]>,
    product_id: Option<[u8; 16]>,
    description: Option<String>,
    quantity: i64,
    unit_price_cents: i64,
    discount: DiscountInput,
}

fn parse_sale_item_request(
    body: &tauri::ipc::InvokeBody,
    free_item: bool,
) -> Result<SaleItemRequest, &'static str> {
    let tauri::ipc::InvokeBody::Json(value) = body else {
        return Err("SALE_INVALID");
    };
    let arguments = value.as_object().ok_or("SALE_INVALID")?;
    let source_key = if free_item {
        "description"
    } else {
        "productId"
    };
    if arguments.len() != 6
        || !arguments.contains_key("saleId")
        || !arguments.contains_key(source_key)
        || !arguments.contains_key("quantity")
        || !arguments.contains_key("unitPriceCents")
        || !arguments.contains_key("discountKind")
        || !arguments.contains_key("discountValue")
    {
        return Err("SALE_INVALID");
    }
    let sale_id = match arguments.get("saleId").ok_or("SALE_INVALID")? {
        value if value.is_null() => None,
        value => Some(parse_id!(value)),
    };
    let product_id = if free_item {
        None
    } else {
        Some(parse_id!(arguments
            .get("productId")
            .ok_or("SALE_INVALID")?))
    };
    let description = if free_item {
        Some(
            arguments
                .get("description")
                .and_then(|value| value.as_str())
                .ok_or("SALE_INVALID")?
                .to_owned(),
        )
    } else {
        None
    };
    let quantity = parse_canonical_i64(
        arguments
            .get("quantity")
            .and_then(|value| value.as_str())
            .ok_or("SALE_INVALID")?,
    )?;
    let unit_price_cents = parse_canonical_i64(
        arguments
            .get("unitPriceCents")
            .and_then(|value| value.as_str())
            .ok_or("SALE_INVALID")?,
    )?;
    let discount_value = parse_canonical_i64(
        arguments
            .get("discountValue")
            .and_then(|value| value.as_str())
            .ok_or("SALE_INVALID")?,
    )?;
    let discount_kind = arguments
        .get("discountKind")
        .and_then(|value| value.as_str())
        .ok_or("SALE_INVALID")?;
    let discount = match discount_kind {
        "amount" => DiscountInput::AmountCents(discount_value),
        "percentage" => DiscountInput::PercentageBasisPoints(discount_value),
        _ => return Err("SALE_INVALID"),
    };
    Ok(SaleItemRequest {
        sale_id,
        product_id,
        description,
        quantity,
        unit_price_cents,
        discount,
    })
}

pub(crate) fn parse_due_at_ms(value: &str) -> Result<i64, &'static str> {
    let bytes = value.as_bytes();
    if bytes.len() != 10
        || bytes[4] != b'-'
        || bytes[7] != b'-'
        || !bytes[..4].iter().all(u8::is_ascii_digit)
        || !bytes[5..7].iter().all(u8::is_ascii_digit)
        || !bytes[8..].iter().all(u8::is_ascii_digit)
    {
        return Err("SALE_INVALID");
    }
    let year = value[0..4].parse::<i64>().map_err(|_| "SALE_INVALID")?;
    let month = value[5..7].parse::<i64>().map_err(|_| "SALE_INVALID")?;
    let day = value[8..10].parse::<i64>().map_err(|_| "SALE_INVALID")?;
    if year == 0 || !(1..=12).contains(&month) {
        return Err("SALE_INVALID");
    }
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let month_days = match month {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    };
    if !(1..=month_days).contains(&day) {
        return Err("SALE_INVALID");
    }

    let adjusted_year = year - if month <= 2 { 1 } else { 0 };
    let era = if adjusted_year >= 0 {
        adjusted_year / 400
    } else {
        (adjusted_year - 399) / 400
    };
    let year_of_era = adjusted_year - era * 400;
    let adjusted_month = month + if month > 2 { -3 } else { 9 };
    let day_of_year = (153 * adjusted_month + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    let days_since_epoch = era * 146_097 + day_of_era - 719_468;
    days_since_epoch
        .checked_mul(86_400_000)
        .and_then(|start| start.checked_add(97_199_000))
        .ok_or("SALE_INVALID")
}

fn parse_finalize_request(
    body: &tauri::ipc::InvokeBody,
) -> Result<FinalizeSaleInput, &'static str> {
    let tauri::ipc::InvokeBody::Json(value) = body else {
        return Err("SALE_INVALID");
    };
    let arguments = value.as_object().ok_or("SALE_INVALID")?;
    if arguments.len() != 3
        || !arguments.contains_key("saleId")
        || !arguments.contains_key("payments")
        || !arguments.contains_key("pending")
    {
        return Err("SALE_INVALID");
    }
    let sale_id = parse_id!(arguments.get("saleId").ok_or("SALE_INVALID")?);
    let payment_values = arguments
        .get("payments")
        .and_then(|value| value.as_array())
        .ok_or("SALE_INVALID")?;
    let payments = payment_values
        .iter()
        .map(|value| {
            let payment = value.as_object().ok_or("SALE_INVALID")?;
            if payment.len() != 3
                || !payment.contains_key("accountId")
                || !payment.contains_key("amountCents")
                || !payment.contains_key("context")
            {
                return Err("SALE_INVALID");
            }
            let account_id = parse_id!(payment.get("accountId").ok_or("SALE_INVALID")?);
            let amount_cents = parse_canonical_i64(
                payment
                    .get("amountCents")
                    .and_then(|value| value.as_str())
                    .ok_or("SALE_INVALID")?,
            )?;
            let context = Context::try_from(
                payment
                    .get("context")
                    .and_then(|value| value.as_str())
                    .ok_or("SALE_INVALID")?,
            )
            .map_err(|_| "SALE_INVALID")?;
            Ok(SalePayment {
                account_id,
                amount_cents,
                context,
            })
        })
        .collect::<Result<Vec<_>, &'static str>>()?;
    let pending = match arguments.get("pending").ok_or("SALE_INVALID")? {
        value if value.is_null() => None,
        value => {
            let terms = value.as_object().ok_or("SALE_INVALID")?;
            if terms.len() != 2
                || !terms.contains_key("customerId")
                || !terms.contains_key("dueDate")
            {
                return Err("SALE_INVALID");
            }
            Some(PendingSaleTerms {
                customer_id: parse_id!(terms.get("customerId").ok_or("SALE_INVALID")?),
                due_at_ms: parse_due_at_ms(
                    terms
                        .get("dueDate")
                        .and_then(|value| value.as_str())
                        .ok_or("SALE_INVALID")?,
                )?,
            })
        }
    };
    Ok(FinalizeSaleInput {
        sale_id,
        payments,
        pending,
    })
}

pub(crate) fn list_sales_catalog_for(
    state: &SaleSetupState,
) -> Result<SaleCatalogWire, &'static str> {
    state.list_catalog()
}

pub(crate) fn add_product_sale_item_from_request_for(
    state: &SaleSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    body: &tauri::ipc::InvokeBody,
) -> Result<AddedSaleItemWire, &'static str> {
    let request = parse_sale_item_request(body, false)?;
    let _write_guard = write_lock.lock().map_err(|_| "SALE_OPERATION_FAILED")?;
    state.add_product(request)
}

pub(crate) fn add_free_sale_item_from_request_for(
    state: &SaleSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    body: &tauri::ipc::InvokeBody,
) -> Result<AddedSaleItemWire, &'static str> {
    let request = parse_sale_item_request(body, true)?;
    let _write_guard = write_lock.lock().map_err(|_| "SALE_OPERATION_FAILED")?;
    state.add_free(request)
}

pub(crate) fn remove_sale_item_from_request_for(
    state: &SaleSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    body: &tauri::ipc::InvokeBody,
) -> Result<(), &'static str> {
    let tauri::ipc::InvokeBody::Json(value) = body else {
        return Err("SALE_INVALID");
    };
    let arguments = value.as_object().ok_or("SALE_INVALID")?;
    if arguments.len() != 2
        || !arguments.contains_key("saleId")
        || !arguments.contains_key("itemId")
    {
        return Err("SALE_INVALID");
    }
    let sale_id = parse_id!(arguments.get("saleId").ok_or("SALE_INVALID")?);
    let item_id = parse_id!(arguments.get("itemId").ok_or("SALE_INVALID")?);
    let _write_guard = write_lock.lock().map_err(|_| "SALE_OPERATION_FAILED")?;
    state.remove_item(sale_id, item_id)
}

pub(crate) fn finalize_sale_from_request_for(
    state: &SaleSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    body: &tauri::ipc::InvokeBody,
) -> Result<FinalizedSaleWire, &'static str> {
    let input = parse_finalize_request(body)?;
    let _write_guard = write_lock.lock().map_err(|_| "SALE_OPERATION_FAILED")?;
    state.finalize(input)
}

#[tauri::command]
pub(crate) fn list_sales_catalog(
    state: tauri::State<'_, SaleSetupState>,
) -> Result<SaleCatalogWire, String> {
    list_sales_catalog_for(&state).map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn add_product_sale_item(
    state: tauri::State<'_, SaleSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<AddedSaleItemWire, String> {
    add_product_sale_item_from_request_for(&state, &write_lock, request.body())
        .map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn add_free_sale_item(
    state: tauri::State<'_, SaleSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<AddedSaleItemWire, String> {
    add_free_sale_item_from_request_for(&state, &write_lock, request.body()).map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn remove_sale_item(
    state: tauri::State<'_, SaleSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    remove_sale_item_from_request_for(&state, &write_lock, request.body()).map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn finalize_sale(
    state: tauri::State<'_, SaleSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<FinalizedSaleWire, String> {
    finalize_sale_from_request_for(&state, &write_lock, request.body()).map_err(str::to_owned)
}
