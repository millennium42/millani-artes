use super::{
    list_sales_catalog, ListSalesCatalogError, SalesCatalogCustomer, SalesCatalogProduct,
    SalesCatalogReadStore,
};

struct FailedCatalogStore;

impl SalesCatalogReadStore for FailedCatalogStore {
    fn read_active_sales_products(
        &self,
    ) -> Result<Vec<SalesCatalogProduct>, ListSalesCatalogError> {
        Err(ListSalesCatalogError)
    }

    fn read_sales_customers(&self) -> Result<Vec<SalesCatalogCustomer>, ListSalesCatalogError> {
        panic!("customer read must stop after the product failure")
    }
}

#[test]
fn list_failure_is_static_and_does_not_read_customers() {
    let error = match list_sales_catalog(&FailedCatalogStore) {
        Ok(_) => panic!("product read failure must be returned"),
        Err(error) => error,
    };
    assert_eq!(error.to_string(), "sales catalog could not be read");
    assert!(std::error::Error::source(&error).is_none());
}
