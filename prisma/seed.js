require('dotenv').config();
const { prisma } = require('../src/config/database');
const { encrypt } = require('../src/utils/encryption');

const SHOP_DOMAIN = 'po-reconcile-dev.myshopify.com';

async function main() {
  // Test shop (token is a placeholder — real token arrives via OAuth).
  const shop = await prisma.shop.upsert({
    where: { shopDomain: SHOP_DOMAIN },
    update: {},
    create: {
      shopDomain: SHOP_DOMAIN,
      accessToken: encrypt('test-access-token'),
      planName: 'free',
    },
  });

  const supplier = await prisma.supplier.upsert({
    where: { shopId_name: { shopId: shop.id, name: 'Sharma Fabrics' } },
    update: {},
    create: {
      shopId: shop.id,
      name: 'Sharma Fabrics',
      gstNumber: '24AAACS9877A1Z5',
    },
  });

  // Sample PO #TEST-001 from the spec (Section 17).
  const po = await prisma.purchaseOrder.upsert({
    where: { shopId_shopifyPOId: { shopId: shop.id, shopifyPOId: 'seed-TEST-001' } },
    update: {},
    create: {
      shopId: shop.id,
      shopifyPOId: 'seed-TEST-001',
      shopifyPONumber: 'PO-TEST-001',
      supplierId: supplier.id,
      supplierName: supplier.name,
      status: 'open',
      currency: 'INR',
      totalAmount: '190000.00',
      orderedAt: new Date('2025-06-01'),
    },
  });

  await prisma.pOLineItem.deleteMany({ where: { purchaseOrderId: po.id } });
  await prisma.pOLineItem.createMany({
    data: [
      { purchaseOrderId: po.id, sku: 'KURTA-BLUE-M', productTitle: 'Blue Kurta', variantTitle: 'Medium', quantityOrdered: 200, unitCost: '380.00', totalCost: '76000.00' },
      { purchaseOrderId: po.id, sku: 'KURTA-BLUE-L', productTitle: 'Blue Kurta', variantTitle: 'Large', quantityOrdered: 180, unitCost: '380.00', totalCost: '68400.00' },
      { purchaseOrderId: po.id, sku: 'KURTA-WHITE-M', productTitle: 'White Kurta', variantTitle: 'Medium', quantityOrdered: 120, unitCost: '380.00', totalCost: '45600.00' },
    ],
  });

  console.log(`Seeded shop=${shop.shopDomain} supplier=${supplier.name} po=${po.shopifyPONumber}`);
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
