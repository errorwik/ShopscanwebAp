import { expect, test } from '@playwright/test';

test('setup wizard, add product, sell, and view receipt', async ({ page }) => {
  await page.goto('/');

  // Setup wizard on clean test DB
  await expect(page.getByText('ShopScan POS Setup')).toBeVisible();
  await page.getByPlaceholder('e.g. Sunrise Supermarket').fill('Test Mart');
  await page.getByPlaceholder('e.g. Alex').fill('Owner');
  const pinInputs = page.locator('input[type="password"]');
  await pinInputs.nth(0).fill('1234');
  await pinInputs.nth(1).fill('1234');
  await page.getByRole('button', { name: 'Complete Setup & Open POS' }).click();

  // Lands on Sell page
  await expect(page.getByRole('heading', { name: 'New Sale' })).toBeVisible();

  // Navigate to Products and add an item
  await page.getByRole('link', { name: 'Products' }).first().click();
  await page.getByRole('button', { name: 'Add Product' }).click();

  const modal = page.locator('form');
  await modal.locator('input').nth(0).fill('5000111222333');
  await modal.locator('input').nth(1).fill('Sparkling Water');
  await modal.locator('input[type="number"]').nth(0).fill('0.80');
  await modal.locator('input[type="number"]').nth(1).fill('1.50');
  await modal.locator('input[type="number"]').nth(2).fill('12');
  await page.getByRole('button', { name: 'Save Product' }).click();

  await expect(page.getByText('Sparkling Water')).toBeVisible();

  // Back to Sell and ring up the product
  await page.getByRole('link', { name: 'Sell' }).first().click();
  await page.getByText('Sparkling Water').first().click();
  await page.getByRole('button', { name: /Charge/ }).click();
  await page.getByRole('button', { name: 'Confirm & Print Receipt' }).click();

  await expect(page.getByRole('dialog', { name: 'Sale Receipt' })).toBeVisible();
  await expect(page.getByText('Test Mart')).toBeVisible();
});
