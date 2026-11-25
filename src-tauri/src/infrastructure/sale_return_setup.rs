use millani_artes::application::cancel_paid_sale::{
    cancel_paid_sale as cancel_paid_sale_use_case,
    preview_sale_cancellation as preview_sale_cancellation_use_case, CancelPaidSaleError,
    SaleCancellationPreview, SaleCancellationRefundPlan, SaleCancellationRefundRoute,
    SaleCancellationRefundTarget, SaleCancellationReturnPlan,
};
use millani_artes::application::record_sale_refund::{
    record_sale_refund as record_sale_refund_use_case, RecordSaleRefundError,
};
use millani_artes::application::record_sale_return::{
    record_sale_return as record_sale_return_use_case, RecordSaleReturnError,
};
use millani_artes::domain::{Context, SaleItem, SaleReturnItem};
use millani_artes::infrastructure::sale_returns::{
    AdapterSqliteSaleCancellationStore, AdapterSqliteSaleRefundStore, AdapterSqliteSaleReturnStore,
};
use rusqlite::{params, Connection};
use std::path::PathBuf;

type ReturnableItemWire = (Vec<u8>, String, String, String);
type ReturnableRefundWire = (Vec<u8>, Vec<u8>, String, String, String);
type ReturnableSaleWire = (
    Vec<u8>,
    String,
    Vec<ReturnableItemWire>,
    Vec<ReturnableRefundWire>,
);
type CancellationReturnWire = (Vec<u8>, String, String);
type CancellationRefundWire = (u8, Vec<u8>, String);
type CancellationPreviewWire = (
    Vec<u8>,
    Vec<CancellationReturnWire>,
    Vec<CancellationRefundWire>,
);
pub(crate) struct SaleReturnSetupState {
    app_data_dir: PathBuf,
}

impl SaleReturnSetupState {
    pub(crate) fn new(app_data_dir: PathBuf) -> Self {
        Self { app_data_dir }
    }

    fn connection(&self) -> Result<Connection, &'static str> {
        super::account_setup::initialize_database_at(&self.app_data_dir)
            .map_err(|_| "SALE_RETURN_FAILED")
    }
}

fn read_id(bytes: Vec<u8>) -> Result<[u8; 16], &'static str> {
    bytes.try_into().map_err(|_| "SALE_RETURN_LOAD_FAILED")
}

fn read_returnable_sales(connection: &Connection) -> Result<Vec<ReturnableSaleWire>, &'static str> {
    let sale_ids = {
        let mut statement = connection
            .prepare(
                "SELECT sale.id FROM main.sales AS sale \
                 WHERE sale.status='finalized' \
                   AND NOT EXISTS (SELECT 1 FROM main.sale_cancellations AS cancellation WHERE cancellation.sale_id=sale.id) \
                 ORDER BY sale.rowid DESC",
            )
            .map_err(|_| "SALE_RETURN_LOAD_FAILED")?;
        let rows = statement
            .query_map([], |row| row.get::<_, Vec<u8>>(0))
            .map_err(|_| "SALE_RETURN_LOAD_FAILED")?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| "SALE_RETURN_LOAD_FAILED")?;
        rows
    };

    let mut sales = Vec::new();
    for sale_blob in sale_ids {
        let sale_id = read_id(sale_blob)?;
        let stored_items = {
            let mut statement = connection
                .prepare(
                    "SELECT id,product_id,description,quantity,unit_price_cents,discount_cents,total_cents \
                     FROM main.sale_items WHERE sale_id=?1 ORDER BY position",
                )
                .map_err(|_| "SALE_RETURN_LOAD_FAILED")?;
            let rows = statement
                .query_map(params![sale_id.as_slice()], |row| {
                    Ok((
                        row.get::<_, Vec<u8>>(0)?,
                        row.get::<_, Option<Vec<u8>>>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, i64>(3)?,
                        row.get::<_, i64>(4)?,
                        row.get::<_, i64>(5)?,
                        row.get::<_, i64>(6)?,
                    ))
                })
                .map_err(|_| "SALE_RETURN_LOAD_FAILED")?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|_| "SALE_RETURN_LOAD_FAILED")?;
            rows
        };

        let mut total_cents = 0_i64;
        let mut returnable_items = Vec::new();
        let mut refundable_items = Vec::new();
        for (item_blob, product_blob, description, quantity, unit_price, discount, total) in
            stored_items
        {
            let item_id = read_id(item_blob)?;
            let product_id = product_blob.map(read_id).transpose()?;
            let item = SaleItem {
                id: item_id,
                product_id,
                description: description.clone(),
                quantity,
                unit_price_cents: unit_price,
                discount_cents: discount,
                total_cents: total,
            };
            total_cents = total_cents
                .checked_add(total)
                .ok_or("SALE_RETURN_LOAD_FAILED")?;

            let prior_returns = {
                let mut statement = connection
                    .prepare(
                        "SELECT sale_item_id,quantity FROM main.sale_return_items \
                         WHERE sale_item_id=?1 ORDER BY rowid",
                    )
                    .map_err(|_| "SALE_RETURN_LOAD_FAILED")?;
                let rows = statement
                    .query_map(params![item_id.as_slice()], |row| {
                        Ok((row.get::<_, Vec<u8>>(0)?, row.get::<_, i64>(1)?))
                    })
                    .map_err(|_| "SALE_RETURN_LOAD_FAILED")?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|_| "SALE_RETURN_LOAD_FAILED")?;
                rows.into_iter()
                    .map(|(sale_item_id, quantity)| {
                        Ok(SaleReturnItem {
                            sale_item_id: read_id(sale_item_id)?,
                            quantity,
                        })
                    })
                    .collect::<Result<Vec<_>, &'static str>>()?
            };
            let available_quantity = item
                .available_return_quantity(&prior_returns)
                .map_err(|_| "SALE_RETURN_LOAD_FAILED")?;
            if available_quantity > 0 {
                returnable_items.push((
                    item_id.to_vec(),
                    description.clone(),
                    quantity.to_string(),
                    available_quantity.to_string(),
                ));
            }

            let return_rows = {
                let mut statement = connection
                    .prepare(
                        "SELECT returned.id,returned.quantity,returned.return_amount_cents,returned.debt_reduction_cents, \
                         COALESCE((SELECT SUM(movement.amount_cents) FROM main.sale_return_refunds AS refund \
                                   JOIN main.movements AS movement ON movement.id=refund.movement_id \
                                   WHERE refund.sale_return_item_id=returned.id),0) \
                         FROM main.sale_return_items AS returned WHERE returned.sale_item_id=?1 ORDER BY returned.rowid",
                    )
                    .map_err(|_| "SALE_RETURN_LOAD_FAILED")?;
                let rows = statement
                    .query_map(params![item_id.as_slice()], |row| {
                        Ok((
                            row.get::<_, Vec<u8>>(0)?,
                            row.get::<_, i64>(1)?,
                            row.get::<_, i64>(2)?,
                            row.get::<_, i64>(3)?,
                            row.get::<_, i64>(4)?,
                        ))
                    })
                    .map_err(|_| "SALE_RETURN_LOAD_FAILED")?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|_| "SALE_RETURN_LOAD_FAILED")?;
                rows
            };
            for (return_blob, return_quantity, return_amount, debt_reduction, refunded) in
                return_rows
            {
                let available_cents = return_amount
                    .checked_sub(debt_reduction)
                    .and_then(|reserved| reserved.checked_sub(refunded))
                    .filter(|available| *available >= 0)
                    .ok_or("SALE_RETURN_LOAD_FAILED")?;
                if available_cents > 0 {
                    refundable_items.push((
                        read_id(return_blob)?.to_vec(),
                        item_id.to_vec(),
                        description.clone(),
                        return_quantity.to_string(),
                        available_cents.to_string(),
                    ));
                }
            }
        }
        if !returnable_items.is_empty() || !refundable_items.is_empty() {
            sales.push((
                sale_id.to_vec(),
                total_cents.to_string(),
                returnable_items,
                refundable_items,
            ));
        }
    }
    Ok(sales)
}

pub(crate) fn list_returnable_sales_for(
    state: &SaleReturnSetupState,
    write_lock: &super::AppDatabaseWriteLock,
) -> Result<Vec<ReturnableSaleWire>, &'static str> {
    let _guard = write_lock.lock().map_err(|_| "SALE_RETURN_LOAD_FAILED")?;
    let connection = state.connection()?;
    read_returnable_sales(&connection)
}

macro_rules! exact_object {
    ($body:expr, [$($key:literal),+ $(,)?]) => {{
        let tauri::ipc::InvokeBody::Json(value) = $body else {
            return Err("SALE_RETURN_INVALID");
        };
        let fields = value.as_object().ok_or("SALE_RETURN_INVALID")?;
        if fields.len() != [$(stringify!($key)),+].len()
            || $(!fields.contains_key($key))||+
        {
            return Err("SALE_RETURN_INVALID");
        }
        fields
    }};
}

macro_rules! parse_id {
    ($value:expr) => {{
        let bytes = ($value).as_array().ok_or("SALE_RETURN_INVALID")?;
        if bytes.len() != 16 {
            return Err("SALE_RETURN_INVALID");
        }
        let mut id = [0; 16];
        for (index, byte) in bytes.iter().enumerate() {
            id[index] = byte
                .as_u64()
                .filter(|byte| *byte <= u8::MAX as u64)
                .ok_or("SALE_RETURN_INVALID")? as u8;
        }
        id
    }};
}

macro_rules! parse_positive_i64 {
    ($value:expr) => {{
        let text = ($value).as_str().ok_or("SALE_RETURN_INVALID")?;
        if text.is_empty() || !text.bytes().all(|byte| byte.is_ascii_digit()) {
            return Err("SALE_RETURN_INVALID");
        }
        let parsed = text.parse::<i64>().map_err(|_| "SALE_RETURN_INVALID")?;
        if parsed <= 0 || parsed.to_string() != text {
            return Err("SALE_RETURN_INVALID");
        }
        parsed
    }};
}

macro_rules! parse_context {
    ($value:expr) => {{
        let text = ($value).as_str().ok_or("SALE_RETURN_INVALID")?;
        Context::try_from(text).map_err(|_| "SALE_RETURN_INVALID")?
    }};
}

macro_rules! parse_target {
    ($kind:expr, $id:expr) => {{
        let id = parse_id!($id);
        match ($kind).as_u64() {
            Some(0) => SaleCancellationRefundTarget::ExistingReturnItem(id),
            Some(1) => SaleCancellationRefundTarget::CancellationReturnForSaleItem(id),
            _ => return Err("SALE_RETURN_INVALID"),
        }
    }};
}

macro_rules! parse_preview {
    ($value:expr) => {{
        let fields = ($value).as_array().ok_or("SALE_RETURN_INVALID")?;
        if fields.len() != 3 {
            return Err("SALE_RETURN_INVALID");
        }
        let returns = fields[1].as_array().ok_or("SALE_RETURN_INVALID")?;
        let refunds = fields[2].as_array().ok_or("SALE_RETURN_INVALID")?;
        let mut return_plans = Vec::with_capacity(returns.len());
        for row in returns {
            let row = row.as_array().ok_or("SALE_RETURN_INVALID")?;
            if row.len() != 3 {
                return Err("SALE_RETURN_INVALID");
            }
            let return_amount_cents = if row[2].as_str() == Some("0") {
                0
            } else {
                parse_positive_i64!(&row[2])
            };
            return_plans.push(SaleCancellationReturnPlan {
                sale_item_id: parse_id!(&row[0]),
                quantity: parse_positive_i64!(&row[1]),
                return_amount_cents,
            });
        }
        let mut refund_plans = Vec::with_capacity(refunds.len());
        for row in refunds {
            let row = row.as_array().ok_or("SALE_RETURN_INVALID")?;
            if row.len() != 3 {
                return Err("SALE_RETURN_INVALID");
            }
            refund_plans.push(SaleCancellationRefundPlan {
                target: parse_target!(&row[0], &row[1]),
                amount_cents: parse_positive_i64!(&row[2]),
            });
        }
        SaleCancellationPreview {
            sale_id: parse_id!(&fields[0]),
            returns: return_plans,
            refunds: refund_plans,
        }
    }};
}

macro_rules! parse_routes {
    ($value:expr) => {{
        let rows = ($value).as_array().ok_or("SALE_RETURN_INVALID")?;
        rows.iter()
            .map(|row| {
                let row = row.as_array().ok_or("SALE_RETURN_INVALID")?;
                if row.len() != 4 {
                    return Err("SALE_RETURN_INVALID");
                }
                Ok(SaleCancellationRefundRoute {
                    target: parse_target!(&row[0], &row[1]),
                    account_id: parse_id!(&row[2]),
                    context: parse_context!(&row[3]),
                })
            })
            .collect::<Result<Vec<_>, &'static str>>()?
    }};
}

fn parse_sale_id_body(body: &tauri::ipc::InvokeBody) -> Result<[u8; 16], &'static str> {
    let fields = exact_object!(body, ["saleId"]);
    Ok(parse_id!(&fields["saleId"]))
}

fn preview_wire(preview: SaleCancellationPreview) -> CancellationPreviewWire {
    let returns = preview
        .returns
        .into_iter()
        .map(|plan| {
            (
                plan.sale_item_id.to_vec(),
                plan.quantity.to_string(),
                plan.return_amount_cents.to_string(),
            )
        })
        .collect();
    let refunds = preview
        .refunds
        .into_iter()
        .map(|plan| {
            let (kind, id) = match plan.target {
                SaleCancellationRefundTarget::ExistingReturnItem(id) => (0, id),
                SaleCancellationRefundTarget::CancellationReturnForSaleItem(id) => (1, id),
            };
            (kind, id.to_vec(), plan.amount_cents.to_string())
        })
        .collect();
    (preview.sale_id.to_vec(), returns, refunds)
}

fn cancellation_error(error: CancelPaidSaleError) -> &'static str {
    match error {
        CancelPaidSaleError::InvalidInput | CancelPaidSaleError::RefundRoutesInvalid => {
            "SALE_CANCEL_INVALID"
        }
        CancelPaidSaleError::SaleNotFound => "SALE_CANCEL_NOT_FOUND",
        CancelPaidSaleError::SaleNotFinalized => "SALE_CANCEL_NOT_FINALIZED",
        CancelPaidSaleError::ReceivableNotSettled => "SALE_CANCEL_NOT_SETTLED",
        CancelPaidSaleError::AlreadyCancelled => "SALE_CANCEL_ALREADY_DONE",
        CancelPaidSaleError::AccountNotFound => "SALE_CANCEL_ACCOUNT_INVALID",
        CancelPaidSaleError::IdGenerationFailed
        | CancelPaidSaleError::ClockFailed
        | CancelPaidSaleError::StoreFailed => "SALE_CANCEL_FAILED",
    }
}

fn preview_cancellation_for(
    state: &SaleReturnSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    sale_id: [u8; 16],
) -> Result<CancellationPreviewWire, &'static str> {
    let _guard = write_lock.lock().map_err(|_| "SALE_CANCEL_FAILED")?;
    let connection = state.connection().map_err(|_| "SALE_CANCEL_FAILED")?;
    let mut store = AdapterSqliteSaleCancellationStore::new(connection);
    preview_sale_cancellation_use_case(sale_id, &mut store)
        .map(preview_wire)
        .map_err(cancellation_error)
}

pub(crate) fn record_sale_return_for(
    state: &SaleReturnSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    body: &tauri::ipc::InvokeBody,
) -> Result<(), &'static str> {
    let fields = exact_object!(body, ["saleItemId", "quantity"]);
    let sale_item_id = parse_id!(&fields["saleItemId"]);
    let quantity = parse_positive_i64!(&fields["quantity"]);
    let _guard = write_lock.lock().map_err(|_| "SALE_RETURN_FAILED")?;
    let connection = state.connection()?;
    let mut store = AdapterSqliteSaleReturnStore::new(connection);
    let mut ids = super::account_setup::SystemUuidGenerator;
    match record_sale_return_use_case(
        sale_item_id,
        quantity,
        &mut ids,
        &super::account_setup::SystemClock,
        &mut store,
    ) {
        Ok(_) => Ok(()),
        Err(RecordSaleReturnError::SaleItemNotFound) => Err("SALE_RETURN_NOT_FOUND"),
        Err(RecordSaleReturnError::QuantityExceedsAvailable) => Err("SALE_RETURN_EXCESS"),
        Err(RecordSaleReturnError::InvalidInput) => Err("SALE_RETURN_INVALID"),
        Err(
            RecordSaleReturnError::IdGenerationFailed
            | RecordSaleReturnError::ClockFailed
            | RecordSaleReturnError::StoreFailed,
        ) => Err("SALE_RETURN_FAILED"),
    }
}

pub(crate) fn record_sale_refund_for(
    state: &SaleReturnSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    body: &tauri::ipc::InvokeBody,
) -> Result<(), &'static str> {
    let fields = exact_object!(
        body,
        ["returnItemId", "amountCents", "accountId", "context"]
    );
    let return_item_id = parse_id!(&fields["returnItemId"]);
    let amount_cents = parse_positive_i64!(&fields["amountCents"]);
    let account_id = parse_id!(&fields["accountId"]);
    let context = parse_context!(&fields["context"]);
    let _guard = write_lock.lock().map_err(|_| "SALE_REFUND_FAILED")?;
    let connection = state.connection()?;
    let mut store = AdapterSqliteSaleRefundStore::new(connection);
    let mut ids = super::account_setup::SystemUuidGenerator;
    match record_sale_refund_use_case(
        return_item_id,
        account_id,
        amount_cents,
        context,
        &mut ids,
        &super::account_setup::SystemClock,
        &mut store,
    ) {
        Ok(_) => Ok(()),
        Err(RecordSaleRefundError::ReturnItemNotFound) => Err("SALE_REFUND_NOT_FOUND"),
        Err(RecordSaleRefundError::AmountExceedsAvailable) => Err("SALE_REFUND_EXCESS"),
        Err(RecordSaleRefundError::InvalidInput) => Err("SALE_REFUND_INVALID"),
        Err(
            RecordSaleRefundError::IdGenerationFailed
            | RecordSaleRefundError::ClockFailed
            | RecordSaleRefundError::StoreFailed,
        ) => Err("SALE_REFUND_FAILED"),
    }
}

pub(crate) fn cancel_paid_sale_for(
    state: &SaleReturnSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    body: &tauri::ipc::InvokeBody,
) -> Result<(), &'static str> {
    let fields = exact_object!(body, ["preview", "routes"]);
    let preview = parse_preview!(&fields["preview"]);
    let routes = parse_routes!(&fields["routes"]);
    let _guard = write_lock.lock().map_err(|_| "SALE_CANCEL_FAILED")?;
    let connection = state.connection()?;
    let mut store = AdapterSqliteSaleCancellationStore::new(connection);
    let mut ids = super::account_setup::SystemUuidGenerator;
    cancel_paid_sale_use_case(
        preview,
        routes,
        &mut ids,
        &super::account_setup::SystemClock,
        &mut store,
    )
    .map_err(cancellation_error)
}

#[tauri::command]
pub(crate) fn list_returnable_sales(
    state: tauri::State<'_, SaleReturnSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
) -> Result<Vec<ReturnableSaleWire>, String> {
    list_returnable_sales_for(&state, &write_lock).map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn record_sale_return(
    state: tauri::State<'_, SaleReturnSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    record_sale_return_for(&state, &write_lock, request.body()).map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn record_sale_refund(
    state: tauri::State<'_, SaleReturnSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    record_sale_refund_for(&state, &write_lock, request.body()).map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn preview_sale_cancellation(
    state: tauri::State<'_, SaleReturnSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<CancellationPreviewWire, String> {
    let sale_id = parse_sale_id_body(request.body()).map_err(str::to_owned)?;
    preview_cancellation_for(&state, &write_lock, sale_id).map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn cancel_paid_sale(
    state: tauri::State<'_, SaleReturnSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    cancel_paid_sale_for(&state, &write_lock, request.body()).map_err(str::to_owned)
}
