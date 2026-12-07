/**
 * Server-side switches for features whose code ships before they are turned on.
 *
 * `MULTI_PAYER_UI_ENABLED=true` offers "Paid by: multiple people" in the web add and edit form.
 * Off by default, so the web can ship before the app supports it. Expenses that several people
 * already paid are always shown and can always be edited back, whatever the flag.
 */
export const isMultiPayerUiEnabled = (value = process.env.MULTI_PAYER_UI_ENABLED) =>
  'true' === value?.trim().toLowerCase();
