use millani_artes::application::generate_fixed_obligation::{
    generate_fixed_obligation as generate_fixed_use_case, GenerateFixedObligationError,
};
use millani_artes::application::generate_variable_obligation::{
    generate_variable_obligation as generate_variable_use_case, GenerateVariableObligationError,
};
use millani_artes::application::mark_obligation_overdue::{
    mark_obligation_overdue as mark_overdue_use_case, MarkObligationOverdueError,
};
use millani_artes::application::pay_recurrence::{
    pay_recurrence as pay_use_case, PayRecurrenceError,
};
use millani_artes::application::supply_obligation_amount::{
    supply_obligation_amount as supply_amount_use_case, SupplyObligationAmountError,
};
use millani_artes::domain::ports::UuidGenerator;
use millani_artes::domain::{
    Context, FixedRecurrence, ObligationState, RecurrenceObligation, VariableRecurrence,
};
use millani_artes::infrastructure::recurrences::AdapterSqliteRecurrenceStore;
use rusqlite::{params, Connection};
use std::path::{Path, PathBuf};

pub(crate) struct RecurrenceSetupState {
    app_data_dir: PathBuf,
}

impl RecurrenceSetupState {
    pub(crate) fn new(app_data_dir: PathBuf) -> Self {
        Self { app_data_dir }
    }

    fn connection(&self) -> Result<Connection, &'static str> {
        super::account_setup::initialize_database_at(&self.app_data_dir)
            .map_err(|_| "RECURRENCE_FAILED")
    }
}

pub(crate) fn initialize_recurrence_setup_at(
    app_data_dir: &Path,
) -> Result<RecurrenceSetupState, super::account_setup::StartupError> {
    super::account_setup::initialize_database_at(app_data_dir)?;
    Ok(RecurrenceSetupState::new(app_data_dir.to_path_buf()))
}

pub(crate) type RecurrencePeriodWire = (
    Vec<u8>,
    String,
    String,
    Option<String>,
    String,
    u8,
    Option<Vec<u8>>,
    Option<String>,
    Option<String>,
    Option<String>,
);

type RecurrenceObligationRow = (
    Vec<u8>,
    Vec<u8>,
    i64,
    i64,
    i64,
    String,
    Option<i64>,
    Option<Vec<u8>>,
    String,
);

fn id_from_blob(bytes: Vec<u8>) -> Result<[u8; 16], &'static str> {
    bytes.try_into().map_err(|_| "RECURRENCE_LIST_FAILED")
}

fn context_from_key(key: &str) -> Result<Context, &'static str> {
    Context::try_from(key).map_err(|_| "RECURRENCE_LIST_FAILED")
}

fn state_from_row(
    state: &str,
    amount: Option<i64>,
    movement_id: Option<Vec<u8>>,
) -> Result<ObligationState, &'static str> {
    match (state, amount, movement_id) {
        ("awaiting_value", None, None) => Ok(ObligationState::AwaitingValue),
        ("payable", Some(amount_cents), None) if amount_cents > 0 => {
            Ok(ObligationState::Payable { amount_cents })
        }
        ("overdue", Some(amount_cents), None) if amount_cents > 0 => {
            Ok(ObligationState::Overdue { amount_cents })
        }
        ("paid", Some(amount_cents), Some(movement_id)) if amount_cents > 0 => {
            Ok(ObligationState::Paid {
                amount_cents,
                movement_id: id_from_blob(movement_id)?,
            })
        }
        _ => Err("RECURRENCE_LIST_FAILED"),
    }
}

fn validate_period(period_year: u16, period_month: u8) -> Result<(), &'static str> {
    if !(1..=9999).contains(&period_year) || !(1..=12).contains(&period_month) {
        Err("RECURRENCE_INVALID")
    } else {
        Ok(())
    }
}

pub(crate) fn list_recurrence_period_for(
    state: &RecurrenceSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    period_year: u16,
    period_month: u8,
) -> Result<Vec<RecurrencePeriodWire>, &'static str> {
    validate_period(period_year, period_month)?;
    let _write_guard = write_lock.lock().map_err(|_| "RECURRENCE_LIST_FAILED")?;
    let connection = state.connection().map_err(|_| "RECURRENCE_LIST_FAILED")?;
    let mut statement = connection
        .prepare(
            "SELECT r.id,r.name,r.kind,r.amount_cents,r.context,r.due_day,
                    o.id,o.due_at_ms,o.state,o.amount_cents,o.movement_id
             FROM main.recurrences r
             LEFT JOIN main.recurrence_obligations o
               ON o.recurrence_id = r.id AND o.period_year = ?1 AND o.period_month = ?2
             ORDER BY r.name COLLATE BINARY, r.id",
        )
        .map_err(|_| "RECURRENCE_LIST_FAILED")?;
    let rows = statement
        .query_map(
            params![i64::from(period_year), i64::from(period_month)],
            |row| {
                Ok((
                    row.get::<_, Vec<u8>>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, Option<i64>>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, i64>(5)?,
                    row.get::<_, Option<Vec<u8>>>(6)?,
                    row.get::<_, Option<i64>>(7)?,
                    row.get::<_, Option<String>>(8)?,
                    row.get::<_, Option<i64>>(9)?,
                    row.get::<_, Option<Vec<u8>>>(10)?,
                ))
            },
        )
        .map_err(|_| "RECURRENCE_LIST_FAILED")?;

    rows.map(|row| {
        let (
            recurrence_id,
            name,
            kind,
            configured_amount,
            context,
            due_day,
            obligation_id,
            due_at_ms,
            obligation_state,
            amount_cents,
            movement_id,
        ) = row.map_err(|_| "RECURRENCE_LIST_FAILED")?;
        let recurrence_id = id_from_blob(recurrence_id)?;
        if name.trim().is_empty() || !(1..=31).contains(&due_day) {
            return Err("RECURRENCE_LIST_FAILED");
        }
        let (kind, configured_amount) = match (kind.as_str(), configured_amount) {
            ("fixed", Some(amount)) if amount > 0 => ("fixed", Some(amount.to_string())),
            ("variable", None) => ("variable", None),
            _ => return Err("RECURRENCE_LIST_FAILED"),
        };
        let context = match context.as_str() {
            "home" | "factory" => context,
            _ => return Err("RECURRENCE_LIST_FAILED"),
        };
        let obligation = match (obligation_id, due_at_ms, obligation_state) {
            (None, None, None) if amount_cents.is_none() && movement_id.is_none() => {
                (None, None, None)
            }
            (Some(id), Some(due_at_ms), Some(obligation_state)) => {
                state_from_row(&obligation_state, amount_cents, movement_id)?;
                (
                    Some(id_from_blob(id)?.to_vec()),
                    Some(due_at_ms.to_string()),
                    Some(obligation_state),
                )
            }
            _ => return Err("RECURRENCE_LIST_FAILED"),
        };
        Ok((
            recurrence_id.to_vec(),
            name,
            kind.to_owned(),
            configured_amount,
            context,
            due_day as u8,
            obligation.0,
            obligation.1,
            obligation.2,
            amount_cents.map(|amount| amount.to_string()),
        ))
    })
    .collect()
}

fn require_exact_arguments(
    body: &tauri::ipc::InvokeBody,
    keys: &[&str],
    error: &'static str,
) -> Result<(), &'static str> {
    let tauri::ipc::InvokeBody::Json(value) = body else {
        return Err(error);
    };
    let arguments = value.as_object().ok_or(error)?;
    if arguments.len() != keys.len() || !keys.iter().all(|key| arguments.contains_key(*key)) {
        return Err(error);
    }
    Ok(())
}

fn parse_id(body: &tauri::ipc::InvokeBody, key: &str) -> Result<[u8; 16], &'static str> {
    let tauri::ipc::InvokeBody::Json(value) = body else {
        return Err("RECURRENCE_INVALID");
    };
    let values = value
        .as_object()
        .and_then(|arguments| arguments.get(key))
        .and_then(|value| value.as_array())
        .ok_or("RECURRENCE_INVALID")?;
    if values.len() != 16 {
        return Err("RECURRENCE_INVALID");
    }
    let mut id = [0_u8; 16];
    for (byte, value) in id.iter_mut().zip(values) {
        *byte = value
            .as_u64()
            .filter(|value| *value <= u64::from(u8::MAX))
            .ok_or("RECURRENCE_INVALID")? as u8;
    }
    Ok(id)
}

fn parse_period(body: &tauri::ipc::InvokeBody) -> Result<(u16, u8), &'static str> {
    let tauri::ipc::InvokeBody::Json(value) = body else {
        return Err("RECURRENCE_INVALID");
    };
    let arguments = value.as_object().ok_or("RECURRENCE_INVALID")?;
    let period_year = arguments
        .get("periodYear")
        .and_then(|value| value.as_u64())
        .and_then(|year| u16::try_from(year).ok())
        .ok_or("RECURRENCE_INVALID")?;
    let period_month = arguments
        .get("periodMonth")
        .and_then(|value| value.as_u64())
        .and_then(|month| u8::try_from(month).ok())
        .ok_or("RECURRENCE_INVALID")?;
    validate_period(period_year, period_month)?;
    Ok((period_year, period_month))
}

fn parse_due_day(body: &tauri::ipc::InvokeBody) -> Result<u8, &'static str> {
    let tauri::ipc::InvokeBody::Json(value) = body else {
        return Err("RECURRENCE_INVALID");
    };
    let day = value
        .as_object()
        .and_then(|arguments| arguments.get("dueDay"))
        .and_then(|value| value.as_u64())
        .and_then(|day| u8::try_from(day).ok())
        .filter(|day| (1..=31).contains(day))
        .ok_or("RECURRENCE_INVALID")?;
    Ok(day)
}

fn parse_amount(body: &tauri::ipc::InvokeBody) -> Result<i64, &'static str> {
    let tauri::ipc::InvokeBody::Json(value) = body else {
        return Err("RECURRENCE_INVALID");
    };
    let amount_text = value
        .as_object()
        .and_then(|arguments| arguments.get("amountCents"))
        .and_then(|value| value.as_str())
        .ok_or("RECURRENCE_INVALID")?;
    if amount_text.is_empty() || !amount_text.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err("RECURRENCE_INVALID");
    }
    let amount = amount_text
        .parse::<i64>()
        .map_err(|_| "RECURRENCE_INVALID")?;
    if amount <= 0 || amount.to_string() != amount_text {
        return Err("RECURRENCE_INVALID");
    }
    Ok(amount)
}

fn parse_context(body: &tauri::ipc::InvokeBody) -> Result<Context, &'static str> {
    let tauri::ipc::InvokeBody::Json(value) = body else {
        return Err("RECURRENCE_INVALID");
    };
    let context = value
        .as_object()
        .and_then(|arguments| arguments.get("context"))
        .and_then(|value| value.as_str())
        .ok_or("RECURRENCE_INVALID")?;
    Context::try_from(context).map_err(|_| "RECURRENCE_INVALID")
}

fn parse_name(body: &tauri::ipc::InvokeBody) -> Result<String, &'static str> {
    let tauri::ipc::InvokeBody::Json(value) = body else {
        return Err("RECURRENCE_INVALID");
    };
    value
        .as_object()
        .and_then(|arguments| arguments.get("name"))
        .and_then(|value| value.as_str())
        .map(str::to_owned)
        .ok_or("RECURRENCE_INVALID")
}

fn read_fixed(
    connection: &Connection,
    recurrence_id: [u8; 16],
) -> Result<FixedRecurrence, &'static str> {
    let (name, kind, amount_cents, context, due_day): (String, String, Option<i64>, String, i64) =
        connection
            .query_row(
                "SELECT name,kind,amount_cents,context,due_day FROM main.recurrences WHERE id=?1",
                [recurrence_id.as_slice()],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                    ))
                },
            )
            .map_err(|error| {
                if matches!(error, rusqlite::Error::QueryReturnedNoRows) {
                    "RECURRENCE_NOT_FOUND"
                } else {
                    "RECURRENCE_FAILED"
                }
            })?;
    let recurrence = FixedRecurrence {
        id: recurrence_id,
        name,
        amount_cents: amount_cents.ok_or("RECURRENCE_INVALID")?,
        context: context_from_key(&context)?,
        due_day: u8::try_from(due_day).map_err(|_| "RECURRENCE_INVALID")?,
    };
    if kind != "fixed" {
        return Err("RECURRENCE_INVALID");
    }
    Ok(recurrence)
}

fn read_variable(
    connection: &Connection,
    recurrence_id: [u8; 16],
) -> Result<VariableRecurrence, &'static str> {
    let (name, kind, amount_cents, context, due_day): (String, String, Option<i64>, String, i64) =
        connection
            .query_row(
                "SELECT name,kind,amount_cents,context,due_day FROM main.recurrences WHERE id=?1",
                [recurrence_id.as_slice()],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                    ))
                },
            )
            .map_err(|error| {
                if matches!(error, rusqlite::Error::QueryReturnedNoRows) {
                    "RECURRENCE_NOT_FOUND"
                } else {
                    "RECURRENCE_FAILED"
                }
            })?;
    if kind != "variable" || amount_cents.is_some() {
        return Err("RECURRENCE_INVALID");
    }
    Ok(VariableRecurrence {
        id: recurrence_id,
        name,
        context: context_from_key(&context)?,
        due_day: u8::try_from(due_day).map_err(|_| "RECURRENCE_INVALID")?,
    })
}

fn read_obligation(
    connection: &Connection,
    obligation_id: [u8; 16],
) -> Result<RecurrenceObligation, &'static str> {
    let (id, recurrence_id, period_year, period_month, due_at_ms, state, amount, movement, context): RecurrenceObligationRow = connection
        .query_row(
            "SELECT id,recurrence_id,period_year,period_month,due_at_ms,state,amount_cents,movement_id,context
             FROM main.recurrence_obligations WHERE id=?1",
            [obligation_id.as_slice()],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                    row.get(5)?,
                    row.get(6)?,
                    row.get(7)?,
                    row.get(8)?,
                ))
            },
        )
        .map_err(|error| {
            if matches!(error, rusqlite::Error::QueryReturnedNoRows) {
                "OBLIGATION_NOT_FOUND"
            } else {
                "RECURRENCE_FAILED"
            }
        })?;
    let id = id_from_blob(id).map_err(|_| "RECURRENCE_FAILED")?;
    let recurrence_id = id_from_blob(recurrence_id).map_err(|_| "RECURRENCE_FAILED")?;
    let period_year = u16::try_from(period_year).map_err(|_| "RECURRENCE_FAILED")?;
    let period_month = u8::try_from(period_month).map_err(|_| "RECURRENCE_FAILED")?;
    let obligation_state =
        state_from_row(&state, amount, movement).map_err(|_| "RECURRENCE_FAILED")?;
    Ok(RecurrenceObligation {
        id,
        recurrence_id,
        period_year,
        period_month,
        due_at_ms,
        state: obligation_state,
        context: context_from_key(&context).map_err(|_| "RECURRENCE_FAILED")?,
    })
}

fn validate_fixed(
    result: Result<RecurrenceObligation, GenerateFixedObligationError>,
) -> Result<(), &'static str> {
    result.map(|_| ()).map_err(|error| match error {
        GenerateFixedObligationError::InvalidInput => "RECURRENCE_INVALID",
        _ => "RECURRENCE_WRITE_FAILED",
    })
}

fn validate_variable(
    result: Result<RecurrenceObligation, GenerateVariableObligationError>,
) -> Result<(), &'static str> {
    result.map(|_| ()).map_err(|error| match error {
        GenerateVariableObligationError::InvalidInput => "RECURRENCE_INVALID",
        _ => "RECURRENCE_WRITE_FAILED",
    })
}

fn store_at(state: &RecurrenceSetupState) -> Result<AdapterSqliteRecurrenceStore, &'static str> {
    state.connection().map(AdapterSqliteRecurrenceStore::new)
}

fn create_fixed(
    state: &RecurrenceSetupState,
    name: String,
    amount_cents: i64,
    context: Context,
    due_day: u8,
    period: (u16, u8),
) -> Result<(), &'static str> {
    let recurrence_id = super::account_setup::SystemUuidGenerator
        .generate()
        .map_err(|_| "RECURRENCE_WRITE_FAILED")?;
    let recurrence = FixedRecurrence {
        id: recurrence_id,
        name,
        amount_cents,
        context,
        due_day,
    };
    let mut ids = super::account_setup::SystemUuidGenerator;
    let mut store = store_at(state)?;
    validate_fixed(generate_fixed_use_case(
        &recurrence,
        period,
        &mut ids,
        &super::account_setup::SystemClock,
        &mut store,
    ))
}

fn create_variable(
    state: &RecurrenceSetupState,
    name: String,
    context: Context,
    due_day: u8,
    period: (u16, u8),
) -> Result<(), &'static str> {
    let recurrence_id = super::account_setup::SystemUuidGenerator
        .generate()
        .map_err(|_| "RECURRENCE_WRITE_FAILED")?;
    let recurrence = VariableRecurrence {
        id: recurrence_id,
        name,
        context,
        due_day,
    };
    let mut ids = super::account_setup::SystemUuidGenerator;
    let mut store = store_at(state)?;
    validate_variable(generate_variable_use_case(
        &recurrence,
        period,
        &mut ids,
        &super::account_setup::SystemClock,
        &mut store,
    ))
}

fn generate_fixed(
    state: &RecurrenceSetupState,
    recurrence_id: [u8; 16],
    period: (u16, u8),
) -> Result<(), &'static str> {
    let connection = state.connection()?;
    let recurrence = read_fixed(&connection, recurrence_id)?;
    let mut store = AdapterSqliteRecurrenceStore::new(connection);
    let mut ids = super::account_setup::SystemUuidGenerator;
    validate_fixed(generate_fixed_use_case(
        &recurrence,
        period,
        &mut ids,
        &super::account_setup::SystemClock,
        &mut store,
    ))
}

fn generate_variable(
    state: &RecurrenceSetupState,
    recurrence_id: [u8; 16],
    period: (u16, u8),
) -> Result<(), &'static str> {
    let connection = state.connection()?;
    let recurrence = read_variable(&connection, recurrence_id)?;
    let mut store = AdapterSqliteRecurrenceStore::new(connection);
    let mut ids = super::account_setup::SystemUuidGenerator;
    validate_variable(generate_variable_use_case(
        &recurrence,
        period,
        &mut ids,
        &super::account_setup::SystemClock,
        &mut store,
    ))
}

fn supply_amount(
    state: &RecurrenceSetupState,
    obligation_id: [u8; 16],
    amount_cents: i64,
) -> Result<(), &'static str> {
    let connection = state.connection()?;
    let obligation = read_obligation(&connection, obligation_id)?;
    let mut store = AdapterSqliteRecurrenceStore::new(connection);
    let mut ids = super::account_setup::SystemUuidGenerator;
    supply_amount_use_case(
        obligation,
        amount_cents,
        &mut ids,
        &super::account_setup::SystemClock,
        &mut store,
    )
    .map(|_| ())
    .map_err(|error| match error {
        SupplyObligationAmountError::InvalidInput => "OBLIGATION_INVALID",
        _ => "OBLIGATION_UPDATE_FAILED",
    })
}

fn mark_overdue(state: &RecurrenceSetupState, obligation_id: [u8; 16]) -> Result<(), &'static str> {
    let connection = state.connection()?;
    let obligation = read_obligation(&connection, obligation_id)?;
    let mut store = AdapterSqliteRecurrenceStore::new(connection);
    let mut ids = super::account_setup::SystemUuidGenerator;
    mark_overdue_use_case(
        obligation,
        &mut ids,
        &super::account_setup::SystemClock,
        &mut store,
    )
    .map(|_| ())
    .map_err(|error| match error {
        MarkObligationOverdueError::InvalidInput => "OBLIGATION_NOT_OVERDUE",
        _ => "OBLIGATION_UPDATE_FAILED",
    })
}

fn pay(
    state: &RecurrenceSetupState,
    obligation_id: [u8; 16],
    account_id: [u8; 16],
) -> Result<(), &'static str> {
    let connection = state.connection()?;
    let obligation = read_obligation(&connection, obligation_id)?;
    let mut store = AdapterSqliteRecurrenceStore::new(connection);
    let mut ids = super::account_setup::SystemUuidGenerator;
    pay_use_case(
        obligation,
        account_id,
        &mut ids,
        &super::account_setup::SystemClock,
        &mut store,
    )
    .map(|_| ())
    .map_err(|error| match error {
        PayRecurrenceError::InvalidInput => "OBLIGATION_NOT_PAYABLE",
        _ => "RECURRENCE_PAYMENT_FAILED",
    })
}

pub(crate) fn list_recurrence_period_from_request_for(
    state: &RecurrenceSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    body: &tauri::ipc::InvokeBody,
) -> Result<Vec<RecurrencePeriodWire>, &'static str> {
    require_exact_arguments(body, &["periodYear", "periodMonth"], "RECURRENCE_INVALID")?;
    let period = parse_period(body)?;
    list_recurrence_period_for(state, write_lock, period.0, period.1)
}

pub(crate) fn create_fixed_from_request_for(
    state: &RecurrenceSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    body: &tauri::ipc::InvokeBody,
) -> Result<(), &'static str> {
    require_exact_arguments(
        body,
        &[
            "name",
            "amountCents",
            "context",
            "dueDay",
            "periodYear",
            "periodMonth",
        ],
        "RECURRENCE_INVALID",
    )?;
    let name = parse_name(body)?;
    let amount = parse_amount(body)?;
    let context = parse_context(body)?;
    let due_day = parse_due_day(body)?;
    let period = parse_period(body)?;
    let _write_guard = write_lock.lock().map_err(|_| "RECURRENCE_WRITE_FAILED")?;
    create_fixed(state, name, amount, context, due_day, period)
}

pub(crate) fn create_variable_from_request_for(
    state: &RecurrenceSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    body: &tauri::ipc::InvokeBody,
) -> Result<(), &'static str> {
    require_exact_arguments(
        body,
        &["name", "context", "dueDay", "periodYear", "periodMonth"],
        "RECURRENCE_INVALID",
    )?;
    let name = parse_name(body)?;
    let context = parse_context(body)?;
    let due_day = parse_due_day(body)?;
    let period = parse_period(body)?;
    let _write_guard = write_lock.lock().map_err(|_| "RECURRENCE_WRITE_FAILED")?;
    create_variable(state, name, context, due_day, period)
}

pub(crate) fn generate_fixed_from_request_for(
    state: &RecurrenceSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    body: &tauri::ipc::InvokeBody,
) -> Result<(), &'static str> {
    require_exact_arguments(
        body,
        &["recurrenceId", "periodYear", "periodMonth"],
        "RECURRENCE_INVALID",
    )?;
    let recurrence_id = parse_id(body, "recurrenceId")?;
    let period = parse_period(body)?;
    let _write_guard = write_lock.lock().map_err(|_| "RECURRENCE_WRITE_FAILED")?;
    generate_fixed(state, recurrence_id, period)
}

pub(crate) fn generate_variable_from_request_for(
    state: &RecurrenceSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    body: &tauri::ipc::InvokeBody,
) -> Result<(), &'static str> {
    require_exact_arguments(
        body,
        &["recurrenceId", "periodYear", "periodMonth"],
        "RECURRENCE_INVALID",
    )?;
    let recurrence_id = parse_id(body, "recurrenceId")?;
    let period = parse_period(body)?;
    let _write_guard = write_lock.lock().map_err(|_| "RECURRENCE_WRITE_FAILED")?;
    generate_variable(state, recurrence_id, period)
}

pub(crate) fn supply_amount_from_request_for(
    state: &RecurrenceSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    body: &tauri::ipc::InvokeBody,
) -> Result<(), &'static str> {
    require_exact_arguments(body, &["obligationId", "amountCents"], "RECURRENCE_INVALID")?;
    let obligation_id = parse_id(body, "obligationId")?;
    let amount = parse_amount(body)?;
    let _write_guard = write_lock.lock().map_err(|_| "OBLIGATION_UPDATE_FAILED")?;
    supply_amount(state, obligation_id, amount)
}

pub(crate) fn mark_overdue_from_request_for(
    state: &RecurrenceSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    body: &tauri::ipc::InvokeBody,
) -> Result<(), &'static str> {
    require_exact_arguments(body, &["obligationId"], "RECURRENCE_INVALID")?;
    let obligation_id = parse_id(body, "obligationId")?;
    let _write_guard = write_lock.lock().map_err(|_| "OBLIGATION_UPDATE_FAILED")?;
    mark_overdue(state, obligation_id)
}

pub(crate) fn pay_from_request_for(
    state: &RecurrenceSetupState,
    write_lock: &super::AppDatabaseWriteLock,
    body: &tauri::ipc::InvokeBody,
) -> Result<(), &'static str> {
    require_exact_arguments(body, &["obligationId", "accountId"], "RECURRENCE_INVALID")?;
    let obligation_id = parse_id(body, "obligationId")?;
    let account_id = parse_id(body, "accountId")?;
    let _write_guard = write_lock.lock().map_err(|_| "RECURRENCE_PAYMENT_FAILED")?;
    pay(state, obligation_id, account_id)
}

#[tauri::command]
pub(crate) fn list_recurrence_period(
    state: tauri::State<'_, RecurrenceSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<Vec<RecurrencePeriodWire>, String> {
    list_recurrence_period_from_request_for(&state, &write_lock, request.body())
        .map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn create_fixed_recurrence(
    state: tauri::State<'_, RecurrenceSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    create_fixed_from_request_for(&state, &write_lock, request.body()).map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn create_variable_recurrence(
    state: tauri::State<'_, RecurrenceSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    create_variable_from_request_for(&state, &write_lock, request.body()).map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn generate_fixed_obligation(
    state: tauri::State<'_, RecurrenceSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    generate_fixed_from_request_for(&state, &write_lock, request.body()).map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn generate_variable_obligation(
    state: tauri::State<'_, RecurrenceSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    generate_variable_from_request_for(&state, &write_lock, request.body()).map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn supply_obligation_amount(
    state: tauri::State<'_, RecurrenceSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    supply_amount_from_request_for(&state, &write_lock, request.body()).map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn mark_obligation_overdue(
    state: tauri::State<'_, RecurrenceSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    mark_overdue_from_request_for(&state, &write_lock, request.body()).map_err(str::to_owned)
}

#[tauri::command]
pub(crate) fn pay_recurrence(
    state: tauri::State<'_, RecurrenceSetupState>,
    write_lock: tauri::State<'_, super::AppDatabaseWriteLock>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    pay_from_request_for(&state, &write_lock, request.body()).map_err(str::to_owned)
}

#[cfg(test)]
#[path = "recurrence_setup_tests.rs"]
mod tests;
