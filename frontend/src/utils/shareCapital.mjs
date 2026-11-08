export function openingSharesError(value, available = 20000) {
    const text = String(value ?? "");
    if (text === "") return "";
    if (!/^\d+(?:\.\d{1,2})?$/.test(text) || !Number.isFinite(Number(text))) return "Enter a valid share capital amount with at most two decimal places.";
    if (Number(text) > Math.min(20000, available)) return "Share capital would exceed the ₦20,000 cumulative limit. Reduce the opening amount or refresh the balance.";
    return "";
}
