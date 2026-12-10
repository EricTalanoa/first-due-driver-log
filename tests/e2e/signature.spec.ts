import { test, expect, later, step, settled, row, pst, PRESTON } from './backend';

// Signing a day, signing again after a change, and the inspection view's signature lines.

const D = '2026-11-20';

test('sign a finished LD day, change it, and sign again with a reason', async ({ page, db, open }) => {
  await open(pst(D, '07:00'), 'LD');
  await expect(page.getByTestId('signature-bar')).toHaveCount(0);
  await step(page, 'Clock in', { pick: 'Preston office' });
  await later(page, 15);
  await step(page, 'Start driving', { pick: 'Preston office' });
  await later(page, 120);
  // Still recording: nothing to sign yet.
  await expect(page.getByTestId('signature-bar')).toHaveCount(0);
  await step(page, 'Arrive · post-trip', { type: 'Hotel – Ellensburg' });
  await later(page, 15);
  await step(page, 'Clock out', { pick: 'Hotel – Ellensburg' });

  const bar = page.getByTestId('signature-bar');
  await expect(bar).toContainText('Not signed yet');
  await bar.getByRole('button', { name: 'Sign this day' }).click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toContainText('I certify these entries are true and correct.');
  await expect(dialog.getByLabel('Driver’s full name')).toHaveValue('Sam Driver');
  await expect(dialog.getByLabel('Truck number that day')).toHaveValue('12');
  await dialog.getByLabel('Truck number that day').fill('7');
  await dialog.getByRole('button', { name: 'Sign', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(bar).toContainText('Signed by Sam Driver');
  await expect(bar).toContainText('Truck 7');
  expect(db.certs).toHaveLength(1);
  expect(db.certs![0]).toMatchObject({ day: D, driver_name: 'Sam Driver', vehicle: '7', reason: null });

  // Fix the miles of the drive: the day now reads as changed.
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await page.getByRole('button', { name: /Edit Driving entry/ }).click();
  await page.locator('dialog[open] input[type=number]').fill('110');
  await page.locator('dialog[open] button.primary').click();
  await settled(page);
  const today = page.getByTestId('signature-bar');
  await expect(today).toContainText('Changed after signing');
  await today.getByRole('button', { name: 'Sign again' }).click();
  await expect(dialog.getByLabel('Truck number that day')).toHaveValue('7');
  await dialog.getByRole('button', { name: 'Sign', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Say what changed');
  await dialog.getByLabel('What changed since you signed').fill('Odometer miles for the drive');
  await dialog.getByRole('button', { name: 'Sign', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(today).toContainText('Signed by Sam Driver');
  expect(db.certs).toHaveLength(2);
  expect(db.certs![1].reason).toBe('Odometer miles for the drive');
  expect(db.certs![1].fingerprint).not.toBe(db.certs![0].fingerprint);

  await page.getByRole('button', { name: 'LD', exact: true }).click();
  await page.getByRole('button', { name: 'Inspection view' }).click();
  const first = page.locator('dialog[open] .inspect-day').first();
  await expect(first.locator('.signature-line')).toContainText('Signed electronically by Sam Driver');
  await expect(first.locator('.signature-line')).toContainText('Re-signed: Odometer miles for the drive');
  await expect(page.locator('dialog[open]')).toContainText('Days marked Signed were certified electronically');
});

test('signing needs a name', async ({ page, db, open }) => {
  db.rows.push(row('On duty', pst(D, '07:00'), pst(D, '15:00'), PRESTON, '', null, 'Other work'));
  db.profile.name = '';
  await open(pst(D, '18:00'));
  await page.getByTestId('signature-bar').getByRole('button', { name: 'Sign this day' }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByLabel('Driver’s full name').fill('   ');
  await dialog.getByRole('button', { name: 'Sign', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Enter your full name');
  expect(db.certs).toHaveLength(0);
});

test('without the signatures table (database not updated yet) the app works as before', async ({ page, db, open }) => {
  db.certs = null;
  db.rows.push(row('On duty', pst(D, '07:00'), pst(D, '15:00'), PRESTON, '', null, 'Other work'));
  await open(pst(D, '18:00'));
  await expect(page.locator('.alert')).toHaveCount(0);
  await expect(page.getByTestId('signature-bar')).toHaveCount(0);
  await page.getByRole('button', { name: 'LD', exact: true }).click();
  await page.getByRole('button', { name: 'Inspection view' }).click();
  await expect(page.locator('dialog[open]')).toContainText('Driver’s signature: ____');
});

test('the weekly limit setting changes the week clock', async ({ page, db, open }) => {
  await open(pst(D, '07:00'));
  await page.getByRole('button', { name: 'Driver and vehicle settings' }).click();
  await page.locator('dialog[open]').getByLabel('Weekly limit').selectOption('60/7');
  await page.locator('dialog[open]').getByRole('button', { name: 'Save details' }).click();
  await settled(page);
  await page.getByRole('button', { name: 'LD', exact: true }).click();
  await step(page, 'Clock in', { pick: 'Preston office' });
  await expect(page.locator('.hos-clocks')).toContainText('of 60 hours in 7 days');
  await page.getByRole('button', { name: 'Inspection view' }).click();
  await expect(page.locator('dialog[open]')).toContainText('On duty, last 7 days');
});
