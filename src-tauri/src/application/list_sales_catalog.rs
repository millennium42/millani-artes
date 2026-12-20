pub struct SalesCatalogProduct {
    pub id: [u8; 16],
    pub name: String,
    pub description: String,
    pub suggested_price_cents: i64,
}

pub struct SalesCatalogCustomer {
    pub id: [u8; 16],
    pub name: String,
}

#[derive(Debug)]
pub struct ListSalesCatalogError;

impl std::fmt::Display for ListSalesCatalogError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "sales catalog could not be read")
    }
}

impl std::error::Error for ListSalesCatalogError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        None
    }
}

pub trait SalesCatalogReadStore {
    fn read_active_sales_products(&self)
        -> Result<Vec<SalesCatalogProduct>, ListSalesCatalogError>;
    fn read_sales_customers(&self) -> Result<Vec<SalesCatalogCustomer>, ListSalesCatalogError>;
}

pub fn list_sales_catalog<S: SalesCatalogReadStore>(
    store: &S,
) -> Result<(Vec<SalesCatalogProduct>, Vec<SalesCatalogCustomer>), ListSalesCatalogError> {
    Ok((
        store.read_active_sales_products()?,
        store.read_sales_customers()?,
    ))
}

#[cfg(test)]
#[path = "list_sales_catalog_tests.rs"]
mod tests;
