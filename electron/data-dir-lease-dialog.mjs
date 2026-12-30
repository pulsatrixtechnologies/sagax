// Both startup paths must show the holder identified at acquisition time.
// Reading the record again could name a different process.
export function showLeaseStartupError(dialog, error) {
  dialog.showErrorBox(
    "Sagax could not start safely",
    error?.message ?? "Another process is using this Sagax data folder.",
  );
}
