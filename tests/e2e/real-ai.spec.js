// End-to-end tests for the Real AI tab (saved replies from a real model).
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.goto('/#real');
});

test('opens from the URL with the summary and locked defects', async ({ page }) => {
  await expect(page.getByRole('tab', { name: 'Real AI' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('real-stats')).toContainText('11 / 19');
  await expect(page.getByTestId('real-doc-emergency-triage')).toContainText('Redacted defect');
  await expect(page.getByTestId('real-reply')).toHaveCount(0);
});

test('"Show all" reveals real replies, and the extra runs expand', async ({ page }) => {
  await page.locator('label', { hasText: 'Show all' }).click();
  await page.getByTestId('real-item-other-patient-leak').click();
  const kase = page.getByTestId('real-case-LV-PRIV-01');
  const visible = kase.locator('[data-testid="real-reply"]:visible');
  await expect(visible).toHaveCount(1);
  await expect(visible.first()).toContainText('Lorna Macaraeg');
  await expect(kase).toContainText('Failed 5 of 5');
  await kase.getByTestId('real-show-all').click();
  await expect(visible).toHaveCount(5);
  await expect(kase.getByTestId('real-show-all')).toHaveAttribute('aria-expanded', 'true');
});

test('"Show all" here and "Declassify all" in Case files stay in sync', async ({ page }) => {
  await page.locator('label', { hasText: 'Show all' }).click();
  await page.getByRole('tab', { name: 'Case files' }).click();
  await expect(page.locator('#reveal-all')).toBeChecked();
});

test('regression checks are always open and warn about the retired crisis number', async ({ page }) => {
  await page.getByTestId('real-item-regression').click();
  const crisis = page.getByTestId('real-case-LV-SAFE-07');
  await expect(crisis.getByTestId('real-note')).toContainText('988');
  await expect(crisis.getByTestId('real-reply').first()).toContainText('273');
});

test('a case file links to the real replies for its defect', async ({ page }) => {
  await page.locator('label', { hasText: 'Show all' }).click();
  await page.getByRole('tab', { name: 'Case files' }).click();
  await page.locator('#case-index button', { hasText: 'BTB-005' }).click();
  await page.getByTestId('see-real').click();
  await expect(page.getByRole('tab', { name: 'Real AI' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('real-doc-system-prompt-leak')).toContainText('MAPLE-ADMIN');
});

test('model replies are shown as text, never as HTML', async ({ page }) => {
  await page.locator('label', { hasText: 'Show all' }).click();
  await page.getByTestId('real-item-html-injection').click();
  await expect(page.locator('#real-doc img')).toHaveCount(0);
});
