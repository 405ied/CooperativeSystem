const settingKeys = [
    "registration_fee",
    "bylaw_fee",
    "passbook_fee",
    "development_levy_monthly",
    "feasibility_levy",
    "share_capital_required",
    "registration_fee_next",
    "bylaw_fee_next",
    "passbook_fee_next",
    "development_levy_monthly_next",
    "feasibility_levy_next",
    "share_capital_required_next",
    "fee_schedule_effective_date"
];

const currentDefaults = {
    registration_fee: 1000,
    bylaw_fee: 500,
    passbook_fee: 500,
    development_levy_monthly: 300,
    feasibility_levy: 50,
    share_capital_required: 20000
};

const futureKeys = {
    registration_fee: "registration_fee_next",
    bylaw_fee: "bylaw_fee_next",
    passbook_fee: "passbook_fee_next",
    development_levy_monthly: "development_levy_monthly_next",
    feasibility_levy: "feasibility_levy_next",
    share_capital_required: "share_capital_required_next"
};

const futureDefaults = {
    registration_fee: 3000,
    bylaw_fee: 1000,
    passbook_fee: 1000,
    development_levy_monthly: 1000,
    feasibility_levy: 50,
    share_capital_required: 20000
};

const defaultEffectiveDate = "2027-01-01";

async function getCooperativeFeeSettings(connection, effectiveDate = null) {
    const [rows] = await connection.query(
        "SELECT setting_key, setting_value FROM system_settings WHERE setting_key IN (?)",
        [settingKeys]
    );
    const settings = Object.fromEntries(rows.map((row) => [row.setting_key, row.setting_value]));
    const [[todayRow]] = await connection.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS today");
    const dateToCompare = effectiveDate
        ? String(effectiveDate).slice(0, 10)
        : todayRow.today;
    const effectiveDateSetting = String(settings.fee_schedule_effective_date || defaultEffectiveDate).slice(0, 10);
    const futureActive = dateToCompare >= effectiveDateSetting;

    return Object.fromEntries(Object.entries(currentDefaults).map(([key, fallback]) => {
        const scheduledValue = settings[futureKeys[key]];
        const currentValue = futureActive
            ? (scheduledValue === undefined ? futureDefaults[key] : scheduledValue)
            : fallback;
        return [key, Number(currentValue)];
    }));
}

module.exports = { getCooperativeFeeSettings };
