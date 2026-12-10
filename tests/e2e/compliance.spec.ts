import { test, expect, later, step, settled, row, pst, PRESTON, type Backend } from './backend';

// Short-haul or log day, the 8-log-days-in-30 warning, shipping details and the inspection view.

const D = '2026-11-20';
const HOTEL = 'Hotel – Spokane Valley, WA';

/** Seeds an overnight LD trip: out to a Spokane hotel, a work day there, and home the third day. */
function seedTrip(db: Backend, day1: string, day2: string, day3: string) {
  db.rows.push(
    row('On duty', pst(day1, '06:30'), pst(day1, '06:45'), PRESTON, '', null, 'Pre-trip inspection | LD trip'),
    row('Driving', pst(day1, '06:45'), pst(day1, '11:30'), PRESTON, HOTEL, 270, 'Driving'),
    row('On duty', pst(day1, '11:30'), pst(day1, '12:00'), HOTEL, '', null, 'Post-trip inspection'),
    row('On duty', pst(day2, '07:00'), pst(day2, '12:00'), HOTEL, '', null, 'Pre-trip inspection | LD trip'),
  );
  if (day3) db.rows.push(
    row('On duty', pst(day3, '06:00'), pst(day3, '06:15'), HOTEL, '', null, 'Pre-trip inspection | LD trip'),
    row('Driving', pst(day3, '06:15'), pst(day3, '11:00'), HOTEL, PRESTON, 270, 'Driving'),
  );
}

test('clocking in on the LD tab asks for shipping details, and the next morning starts with them', async ({ page, db, open }) => {
  await open(pst(D, '06:30'), 'LD');
  await expect(page.getByRole('button', { name: /Estimate an LD day/ })).toHaveCount(0);
  await page.locator('.step-buttons button', { hasText: 'Clock in' }).click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog.getByLabel('Commodity')).toHaveValue('Household goods');
  await dialog.getByLabel('Bill of lading or job number').fill('BL-2291');
  await dialog.getByLabel('Shipper (customer)').fill('Jordan Lee');
  await dialog.locator('button.primary').click();
  await settled(page);
  expect(db.open).toMatchObject({ document: 'BL-2291', shipper: 'Jordan Lee', commodity: 'Household goods' });

  await later(page, 15);
  await step(page, 'Start driving', { pick: 'Preston office' });
  await later(page, 300);
  await step(page, 'Arrive · post-trip', { type: HOTEL });
  await later(page, 15);
  await step(page, 'Clock out', { pick: HOTEL });

  // The next morning, at the hotel.
  await later(page, 13 * 60);
  await page.locator('.step-buttons button', { hasText: 'Clock in' }).click();
  await expect(dialog.getByLabel('Bill of lading or job number')).toHaveValue('BL-2291');
  await expect(dialog.getByLabel('Shipper (customer)')).toHaveValue('Jordan Lee');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('button', { name: 'Inspection view' }).click();
  const yesterday = page.locator('dialog[open] .inspect-day').nth(1);
  await expect(yesterday).toHaveAttribute('data-kind', 'log');
  await expect(yesterday).toContainText('Hotel stop');
  await expect(yesterday).toContainText('Shipping: B/L or job BL-2291 · Jordan Lee · Household goods');
});

test('the first LD trip of the month ends without a warning', async ({ page, db, open }) => {
  seedTrip(db, '2026-11-18', '2026-11-19', '');
  await open(pst(D, '06:00'), 'LD');
  await step(page, 'Clock in', { pick: HOTEL });
  await later(page, 15);
  await step(page, 'Start driving', { pick: HOTEL });
  await later(page, 280);
  await step(page, 'Arrive · post-trip', { pick: 'Preston office' });
  await later(page, 15);
  await step(page, 'Clock out', { pick: 'Preston office' });
  await expect(page.getByRole('heading', { name: 'Off the clock' })).toBeVisible();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.getByTestId('log-day-count')).toContainText('3 of 8');
});

test('ending the second LD trip in 30 days warns about the 8-day limit', async ({ page, db, open }) => {
  seedTrip(db, '2026-11-02', '2026-11-03', '2026-11-04');
  seedTrip(db, '2026-11-18', '2026-11-19', '');
  await open(pst(D, '06:00'), 'LD');
  await expect(page.getByTestId('log-day-count')).toContainText('5 of 8');
  await step(page, 'Clock in', { pick: HOTEL });
  await later(page, 15);
  await step(page, 'Start driving', { pick: HOTEL });
  await later(page, 280);
  await step(page, 'Arrive · post-trip', { pick: 'Preston office' });
  await later(page, 15);
  await page.locator('.step-buttons button', { hasText: 'Clock out' }).click();
  await page.locator('dialog[open] button.primary').click();
  const warning = page.getByRole('dialog').filter({ hasText: 'log days used' });
  await expect(warning).toBeVisible();
  await expect(warning).toContainText('6 of 8 log days used');
  await expect(warning).toContainText('After 2 more, the next log day');
  await expect(warning).toContainText('registered ELD');
  await warning.getByRole('button', { name: 'OK' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.getByTestId('log-day-count')).toContainText('6 of 8');
});

test('past 8 log days the pop-up says an ELD is needed', async ({ page, db, open }) => {
  seedTrip(db, '2026-10-30', '2026-10-31', '2026-11-01');
  seedTrip(db, '2026-11-06', '2026-11-07', '2026-11-08');
  seedTrip(db, '2026-11-18', '2026-11-19', '');
  await open(pst(D, '06:00'), 'LD');
  await expect(page.getByTestId('log-day-count')).toContainText('8 of 8');
  await step(page, 'Clock in', { pick: HOTEL });
  await later(page, 15);
  await page.locator('.step-buttons button', { hasText: 'Clock out' }).click();
  await page.locator('dialog[open] button.primary').click();
  const warning = page.getByRole('dialog').filter({ hasText: 'An ELD is needed' });
  await expect(warning).toBeVisible();
  await expect(warning).toContainText('9 days in the last 30');
});

test('a Simple day far from Preston warns that it needs a full log', async ({ page, db: _db, open }) => {
  await open(pst(D, '18:00'));
  await page.getByRole('button', { name: 'Add entry' }).click();
  await page.getByRole('button', { name: /Simple day/ }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByPlaceholder('e.g. Issaquah').fill('Issaquah');
  await dialog.getByPlaceholder('e.g. Seattle').fill('Seattle');
  await expect(dialog.locator('.plan-preview')).toContainText('mi');
  await expect(dialog.locator('.short-haul-warning')).toHaveCount(0);
  await dialog.getByPlaceholder('e.g. Seattle').fill('Spokane');
  await expect(dialog.locator('.short-haul-warning')).toContainText('This day needs a full log');
  await expect(dialog.locator('.short-haul-warning')).toContainText('Spokane, WA is more than 150 air-miles from Preston');
  // Back to a local job, but a 15h 45m day: allowed twice a week for non-CDL trucks.
  await dialog.getByPlaceholder('e.g. Seattle').fill('Seattle');
  await dialog.locator('input[type=time]').nth(0).fill('07:45');
  await dialog.locator('input[type=time]').nth(1).fill('23:30');
  await expect(dialog.locator('.plan-preview')).toContainText('mi');
  await expect(dialog.locator('.short-haul-warning')).toHaveCount(0);
  // Over 16 hours is never short-haul.
  await dialog.locator('input[type=time]').nth(0).fill('05:00');
  await expect(dialog.locator('.short-haul-warning')).toContainText('Released after 18h 30m');
});

test('a local day shows as a short-haul time record, on Today and in the inspection view', async ({ page, db: _db, open }) => {
  await open(pst(D, '18:00'));
  await page.getByRole('button', { name: 'Add entry' }).click();
  await page.getByRole('button', { name: /Simple day/ }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByPlaceholder('e.g. Issaquah').fill('Issaquah');
  await dialog.getByPlaceholder('e.g. Seattle').fill('Seattle');
  await dialog.locator('input[type=time]').nth(0).fill('07:45');
  await dialog.locator('input[type=time]').nth(1).fill('16:00');
  await dialog.getByRole('button', { name: 'Add day' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('day-kind')).toContainText('Short-haul day · time record');
  await expect(page.getByTestId('day-kind')).toContainText('Reported 7:45 AM, released 4:00 PM, 7h 45m on duty');

  await page.getByRole('button', { name: 'LD', exact: true }).click();
  await page.getByRole('button', { name: 'Inspection view' }).click();
  const today = page.locator('dialog[open] .inspect-day').first();
  await expect(today).toHaveAttribute('data-kind', 'short-haul');
  await expect(today.locator('.time-record')).toContainText('Reported for duty7:45 AM');
  await expect(today.locator('.time-record')).toContainText('Released from duty4:00 PM');
  await expect(today.locator('.hos svg')).toHaveCount(0);
  await expect(page.locator('dialog[open]')).toContainText('Log days, last 30');
});

test('a log day shows its reason under the chart on Today', async ({ page, db, open }) => {
  db.rows.push(row('Driving', pst(D, '08:00'), pst(D, '10:00'), PRESTON, 'Tacoma, WA', 40, 'Driving'));
  await open(pst(D, '18:00'));
  await expect(page.getByTestId('day-kind')).toContainText('Log day');
  await expect(page.getByTestId('day-kind')).toContainText('Ended at Tacoma, WA, not back at Preston');
});
