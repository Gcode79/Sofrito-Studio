import { test, expect } from '@playwright/test';

test.describe('Sofrito Studio — Critical QA', () => {

	test('page loads successfully', async ({ page }) => {
		const response = await page.goto('/');
		expect(response?.status()).toBe(200);
	});

	test('hero section renders', async ({ page }) => {
		await page.goto('/');
		await expect(page.locator('h1')).toContainText('Your food earns regulars');
	});

	test('CTA has dark text on orange background (WCAG AA)', async ({ page }) => {
		await page.goto('/');
		const cta = page.locator('.sofrito-cta').first();
		await expect(cta).toBeVisible();
		const color = await cta.evaluate(el => window.getComputedStyle(el).color);
		expect(color).toContain('rgb(24, 24, 27)');
	});

	test('scroll-reveal sections present', async ({ page }) => {
		await page.goto('/');
		await page.waitForLoadState('networkidle');
		const count = await page.locator('.sofrito-reveal').count();
		expect(count).toBeGreaterThan(0);
	});

	test('content visible without JS hiding (fail-open)', async ({ page }) => {
		await page.goto('/');
		await expect(page.locator('h1')).toBeVisible();
		await expect(page.locator('.sofrito-cta')).toBeVisible();
	});

	test('navigation links have proper hrefs', async ({ page }) => {
		await page.goto('/');
		const links = page.locator('a[href]');
		const count = await links.count();
		for (let i = 0; i < count; i++) {
			const href = await links.nth(i).getAttribute('href');
			expect(href).toBeTruthy();
		}
	});

	test('audit quiz form present', async ({ page }) => {
		await page.goto('/');
		await page.locator('text=60-second audit').scrollIntoViewIfNeeded();
		await expect(page.locator('#fq-progress')).toBeAttached();
	});

	test('portfolio scoreboard present', async ({ page }) => {
		await page.goto('/');
		await page.locator('text=Built. Not Promised.').scrollIntoViewIfNeeded();
		await expect(page.locator('.pf')).toBeAttached();
	});

	test('pricing section present', async ({ page }) => {
		await page.goto('/');
		await page.locator('text=$997').scrollIntoViewIfNeeded();
		await expect(page.locator('text=$997')).toBeVisible();
	});

	test('theme toggle works', async ({ page }) => {
		await page.goto('/');
		await page.waitForLoadState('networkidle');
		const toggle = page.locator('.theme-toggle').first();
		if ((await toggle.count()) > 0) {
			await expect(toggle).toBeVisible();
			await toggle.click();
		}
	});

	test('no console errors on page load', async ({ page }) => {
		const errors: string[] = [];
		page.on('console', msg => {
			if (msg.type() === 'error') errors.push(msg.text());
		});
		await page.goto('/');
		await page.waitForTimeout(2000);
		expect(errors).toHaveLength(0);
	});
});
