fn main() {
    let attributes =
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "create_account",
            "create_category",
            "list_accounts",
            "create_entry",
            "create_exit",
            "create_transfer",
            "create_product",
            "create_customer",
            "list_sale_catalog",
            "add_product_sale_item",
            "add_free_sale_item",
            "read_sale",
            "remove_sale_item",
            "finalize_sale",
            "list_open_receivables",
            "record_receivable_receipt",
            "list_returnable_sales",
            "record_sale_return",
            "record_sale_refund",
            "preview_sale_cancellation",
            "cancel_paid_sale",
            "security_probe_report",
        ]));
    tauri_build::try_build(attributes).expect("TAURI_BUILD_FAILED");
}
