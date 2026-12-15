
const categoryData = require('./categoryData');

const productMap = new Map();

for (const category of categoryData) {
    const products = [
        ...(category.products || []),
        ...(category.relatedProducts || [])
    ];

    for (const product of products) {
        const existingProduct = productMap.get(product.id);

        if (existingProduct) {
            continue;
        }

        productMap.set(product.id, {
            ...product,
            categorySlug: product.categorySlug || category.slug,
            relatedProductIds: product.relatedProductIds || []
        });
    }
}

const productData = Array.from(productMap.values());

console.log(`Unique products collected: ${productData.length}`);

module.exports = productData;
