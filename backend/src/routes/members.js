const {markOnboardingFulfilled}=require("../services/onboardingEligibility");
const express = require("express");
const multer = require("multer");
const XLSX = require("xlsx");
const crypto = require("crypto");
const pool = require("../db");
const { ensureMemberObligations } = require("../services/memberObligations");
const { formatMembershipNumber, generateMembershipNumber, previewHarmonization } = require("../services/membershipNumbers");

const {
    authenticateToken,
    requireRole
} = require("../middleware/auth");

const { memberOrderBy } = require("../services/memberSorting");
const router = express.Router();
const memberImportUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const MEMBER_IMPORT_COLUMNS = [
    ["Membership Number", "membershipNo"], ["First Name", "firstName"], ["Middle Name", "middleName"],
    ["Last Name", "lastName"], ["Phone", "phone"], ["Email", "email"], ["Gender", "gender"],
    ["Date of Birth", "dateOfBirth"], ["Address", "address"], ["Occupation", "occupation"],
    ["Employer", "employer"], ["Joined Date", "joinedDate"], ["Command", "command"],
    ["Branch Code", "branchCode"],
    ["Rank Code", "rankCode"], ["Actual Monthly Salary", "actualMonthlySalary"],
    ["Next of Kin Name", "nextOfKinName"], ["Next of Kin Relationship", "nextOfKinRelationship"],
    ["Next of Kin Phone", "nextOfKinPhone"], ["Next of Kin Email", "nextOfKinEmail"],
    ["Next of Kin Address", "nextOfKinAddress"], ["Special Member", "specialMember"]
];
const normalizeImportHeader = (value) => String(value ?? "").trim().replace(/\s+/g, " ").toUpperCase();
const OPTIONAL_MEMBER_IMPORT_COLUMNS = new Set(["Occupation", "Employer", "Command", "Branch Code", "Special Member"]);
const memberImportHeaderIndex = (headers) => {
    const map = new Map(headers.map((value, index) => [normalizeImportHeader(value), index]));
    // Older workbooks used Branch Code where current NIS records use Command.
    if (!map.has("COMMAND") && map.has("BRANCH CODE")) map.set("COMMAND", map.get("BRANCH CODE"));
    return map;
};
const isSpecialMemberImport = (flag, membershipNo) =>
    /^(YES|Y|TRUE|1)$/i.test(String(flag ?? "").trim()) || /^OS\/AS\//i.test(String(membershipNo ?? "").trim());
const importDate = (value) => {
    if (!value) return "";
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
};

const onboardingSchemaMissing = (error) => error?.code === "ER_NO_SUCH_TABLE";

function stagingRowsFromWorkbook(workbook, referenceData) {
    const sheet = workbook.Sheets["Existing Members"];
    if (!sheet) return [{ sheetName: "Existing Members", rowType: "member", sourceRow: 1, membershipNo: "", payload: {}, errors: ["Existing Members sheet is missing."], warnings: [], validationStatus: "invalid" }];
    const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true });
    const headers = memberImportHeaderIndex(matrix[0] || []);
    const missing = MEMBER_IMPORT_COLUMNS.filter(([label]) => !OPTIONAL_MEMBER_IMPORT_COLUMNS.has(label) && !headers.has(normalizeImportHeader(label))).map(([label]) => label);
    if (missing.length) return [{ sheetName: "Existing Members", rowType: "member", sourceRow: 1, membershipNo: "", payload: {}, errors: [`Missing columns: ${missing.join(", ")}.`], warnings: [], validationStatus: "invalid" }];

    const seenMemberships = new Set();
    const seenPhones = new Set();
    const seenEmails = new Set();
    return matrix.slice(1).map((source, index) => {
        const data = Object.fromEntries(MEMBER_IMPORT_COLUMNS.map(([label, key]) => [key, headers.has(normalizeImportHeader(label)) ? source[headers.get(normalizeImportHeader(label))] ?? "" : ""]));
        if (!headers.has("COMMAND")) data.branchCode = "";
        if (!Object.values(data).some((value) => String(value ?? "").trim())) return null;
        data.membershipNo = String(data.membershipNo || "").trim().toUpperCase();
        data.phone = String(data.phone || "").trim();
        data.email = String(data.email || "").trim();
        data.joinedDate = importDate(data.joinedDate);
        data.dateOfBirth = importDate(data.dateOfBirth);
        data.actualMonthlySalary = data.actualMonthlySalary === "" ? null : Number(data.actualMonthlySalary);
        data.specialMember = isSpecialMemberImport(data.specialMember, data.membershipNo);
        data.gender = String(data.gender || "").trim().toLowerCase();
        const errors = [];
        const warnings = [];
        for (const [key, label] of [["membershipNo", "Membership Number"], ["firstName", "First Name"], ["lastName", "Last Name"], ["phone", "Phone"], ["joinedDate", "Joined Date"]]) if (!String(data[key] || "").trim()) errors.push(`${label} is required.`);
        if (data.membershipNo && !(data.specialMember ? /^OS\/AS\/\d{2}\/\d{3}$/.test(data.membershipNo) : /^OS\/A\/\d{2}\/\d{3}$/.test(data.membershipNo))) errors.push(data.specialMember ? "Special-member number must use OS/AS/YY/NNN." : "Membership number must use OS/A/YY/NNN.");
        if (data.gender && !["male", "female", "other", "prefer_not_to_say"].includes(data.gender)) errors.push("Gender must be Male, Female, Other, or Prefer not to say.");
        const membershipKey = normalizeImportHeader(data.membershipNo);
        const phoneKey = normalizeImportHeader(data.phone);
        const emailKey = normalizeImportHeader(data.email);
        if (membershipKey && (referenceData.existingMemberships.has(membershipKey) || seenMemberships.has(membershipKey))) errors.push("Membership number already exists or is duplicated in this file.");
        if (phoneKey && (referenceData.existingPhones.has(phoneKey) || seenPhones.has(phoneKey))) errors.push("Phone already exists or is duplicated in this file.");
        if (emailKey && (referenceData.existingEmails.has(emailKey) || seenEmails.has(emailKey))) errors.push("Email already exists or is duplicated in this file.");
        if (membershipKey) seenMemberships.add(membershipKey);
        if (phoneKey) seenPhones.add(phoneKey);
        if (emailKey) seenEmails.add(emailKey);
        if (!data.specialMember && data.rankCode && !referenceData.validRanks.has(normalizeImportHeader(data.rankCode))) errors.push("Rank Code is not configured or active.");
        if (data.branchCode && !referenceData.validBranches.has(normalizeImportHeader(data.branchCode))) errors.push("Branch Code is not configured or active.");
        if (data.actualMonthlySalary !== null && (!Number.isFinite(data.actualMonthlySalary) || data.actualMonthlySalary <= 0)) errors.push("Actual Monthly Salary must be a positive amount.");
        if (data.specialMember) warnings.push("OS/AS special retired member: DSI eligibility salary cap will be used. Rank Code and Actual Monthly Salary values are not recorded as personal rank or salary.");
        else if (!data.rankCode && !data.actualMonthlySalary) warnings.push("Rank and actual salary are both missing; loan eligibility will remain unavailable.");
        if (!data.nextOfKinName || !data.nextOfKinPhone) warnings.push("Next-of-kin name or phone is incomplete.");
        return { sheetName: "Existing Members", rowType: "member", sourceRow: index + 2, membershipNo: data.membershipNo, payload: data, errors, warnings, validationStatus: errors.length ? "invalid" : warnings.length ? "review" : "valid" };
    }).filter(Boolean);
}

router.get(
    "/",
    authenticateToken,
    async (req, res) => {
        try {
            const orderBy = memberOrderBy(req.query.sort);
            if (!orderBy) return res.status(400).json({ success: false, message: "Choose a valid member sort order." });
            const [members] = await pool.query(`
                SELECT
                    m.member_id,
                    m.membership_no,
                    m.first_name,
                    m.middle_name,
                    m.last_name,
                    m.phone,
                    m.email,
                    m.gender,
                    m.joined_date,
                    m.status,
                    b.branch_name
                FROM members m
                LEFT JOIN branches b
                    ON b.branch_id = m.branch_id
                ORDER BY ${orderBy}
            `);

            return res.json({
                success: true,
                count: members.length,
                data: members
            });

        } catch (error) {
            console.error("Get members error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to retrieve members."
            });
        }
    }
);

router.post(
    "/",
    authenticateToken,
    requireRole(
        "Super Administrator",
        "Member Officer",
        "Manager",
        "General Secretary"
    ),
    async (req, res) => {

        const connection = await pool.getConnection();

        try {
            await connection.beginTransaction();

            const {
                branchId,
                registrationMode,
                existingMembershipNo,
                serviceNumber,
                firstName,
                middleName,
                lastName,
                phone,
                email,
                gender,
                dateOfBirth,
                dateOfFirstAppointment,
                address,
                command,
                joinedDate,
                rankId,
                actualMonthlySalary,
                specialMember = false,
                nextOfKinName,
                nextOfKinRelationship,
                nextOfKinPhone,
                nextOfKinEmail,
                nextOfKinAddress
            } = req.body;

            if (
                !firstName ||
                !lastName ||
                !phone ||
                !email ||
                !gender ||
                !dateOfBirth ||
                !joinedDate ||
                !command ||
                !address ||
                (!specialMember && (!serviceNumber || !dateOfFirstAppointment || !rankId || !actualMonthlySalary)) ||
                !nextOfKinName ||
                !nextOfKinRelationship ||
                !nextOfKinPhone ||
                !nextOfKinEmail ||
                !nextOfKinAddress
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Complete all required membership, service, rank, salary and next-of-kin fields."
                });
            }

            const salary = actualMonthlySalary ? Number(actualMonthlySalary) : null;
            const selectedRankId = specialMember ? null : Number(rankId);
            if (!specialMember && (!Number.isInteger(selectedRankId) || selectedRankId <= 0 || !Number.isFinite(salary) || salary <= 0)) {
                await connection.rollback();
                return res.status(400).json({ success: false, message: "Select a valid rank and enter an actual monthly salary greater than zero." });
            }

            const [rankRows] = await connection.query(
                "SELECT rank_id FROM nis_ranks WHERE rank_id = ? LIMIT 1",
                [selectedRankId]
            );
            if (!specialMember && !rankRows.length) {
                await connection.rollback();
                return res.status(400).json({ success: false, message: "Selected NIS rank was not found." });
            }

            const isExistingMember = registrationMode === "existing";
            if (specialMember && !isExistingMember) {
                await connection.rollback();
                return res.status(400).json({ success: false, message: "Special retired-member registration requires a verified existing OS/AS membership number." });
            }
            let membershipNo;
            if (isExistingMember) {
                membershipNo = String(existingMembershipNo || "").trim().toUpperCase().replace(/\s+/g, "");
                const numberMatch = specialMember ? membershipNo.match(/^OS\/AS\/(\d{2})\/(\d{3})$/) : membershipNo.match(/^OS\/A\/(\d{2})\/(\d{3})$/);
                if (!numberMatch) {
                    await connection.rollback();
                    return res.status(400).json({ success: false, message: specialMember ? "Enter the special-member number as OS/AS/YY/NNN." : "Enter the existing number as OS/A/YY/NNN, for example OS/A/15/015." });
                }
                const joinedYear = String(joinedDate).slice(2, 4);
                if (numberMatch[1] !== joinedYear) {
                    await connection.rollback();
                    return res.status(400).json({ success: false, message: `The membership-number year ${numberMatch[1]} does not match the Date Joined year ${joinedYear}. Confirm the official joining date.` });
                }
                const serial = Number(numberMatch[2]);
                if (serial < 1) {
                    await connection.rollback();
                    return res.status(400).json({ success: false, message: "The membership serial must be at least 0001." });
                }
                const [serialRows] = specialMember ? [[]] : await connection.query(`SELECT member_id, membership_no FROM members
                    WHERE membership_no REGEXP '[0-9]+$'
                      AND CAST(REGEXP_SUBSTR(membership_no, '[0-9]+$') AS UNSIGNED) = ? LIMIT 1`, [serial]);
                if (serialRows.length) {
                    await connection.rollback();
                    return res.status(409).json({ success: false, message: `Continuous serial ${numberMatch[2]} is already assigned to ${serialRows[0].membership_no}.` });
                }
            } else {
                ({ membershipNo } = await generateMembershipNumber(connection, joinedDate));
            }

            const [memberResult] = await connection.query(
                `
                INSERT INTO members
                (
                    branch_id,
                    membership_no,
                    is_special_member,
                    service_number,
                    first_name,
                    middle_name,
                    last_name,
                    phone,
                    email,
                    gender,
                    date_of_birth,
                    first_appointment_date,
                    address,
                    command_name,
                    joined_date,
                    rank_id,
                    actual_monthly_salary,
                    next_of_kin_name,
                    next_of_kin_relationship,
                    next_of_kin_phone,
                    next_of_kin_email,
                    next_of_kin_address,
                    status
                )
                VALUES
                (
                    ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active'
                )
                `,
                [
                    branchId || null,
                    membershipNo,
                    Boolean(specialMember),
                    serviceNumber || null,
                    firstName,
                    middleName || null,
                    lastName,
                    phone,
                    email || null,
                    gender || null,
                    dateOfBirth || null,
                    dateOfFirstAppointment || null,
                    address || null,
                    command,
                    joinedDate,
                    selectedRankId,
                    salary,
                    nextOfKinName,
                    nextOfKinRelationship,
                    nextOfKinPhone,
                    nextOfKinEmail || null,
                    nextOfKinAddress
                ]
            );

            const memberId = memberResult.insertId;

            const [accountTypes] = await connection.query(
                `
                SELECT
                    account_type_id,
                    code
                FROM member_account_types
                WHERE code IN ('ORD_SAV', 'TGT_SAV', 'SHARES')
                  AND is_active = TRUE
                `
            );

            if (accountTypes.length !== 3) {
                throw new Error(
                    "Required member account types are not fully configured."
                );
            }

            for (const accountType of accountTypes) {
                const accountNo =
                    `${membershipNo}-${accountType.code}`;

                await connection.query(
                    `
                    INSERT INTO member_accounts
                    (
                        member_id,
                        account_type_id,
                        account_no,
                        opened_date,
                        status
                    )
                    VALUES
                    (?, ?, ?, ?, 'active')
                    `,
                    [
                        memberId,
                        accountType.account_type_id,
                        accountNo,
                        joinedDate
                    ]
                );
            }

            if (isExistingMember) await markOnboardingFulfilled(connection,memberId,req.user.userId,'Registered as an existing member with historical onboarding obligations fulfilled.');
            if (!isExistingMember) {
                await ensureMemberObligations(connection, {
                    memberId,
                    effectiveDate: joinedDate,
                    userId: req.user.userId
                });
            }

            await connection.commit();

            return res.status(201).json({
                success: true,
                message: isExistingMember
                    ? "Existing member registered with the verified membership number and default accounts. Historical balances remain ready for controlled migration."
                    : "Member registered with default accounts and compulsory obligations successfully.",
                memberId,
                membershipNo
            });

        } catch (error) {
            await connection.rollback();

            console.error("Create member error:", error);

            if (error.code === "ER_DUP_ENTRY") {
                return res.status(409).json({
                    success: false,
                    message:
                        "Membership number, phone, email or account number already exists."
                });
            }

            return res.status(500).json({
                success: false,
                message:
                    error.message ||
                    "Unable to register member."
            });

        } finally {
            connection.release();
        }
    }
);

router.get(
    "/numbering-preview",
    authenticateToken,
    requireRole("Super Administrator", "Manager", "Member Officer"),
    async (req, res) => {
        try {
            const [members] = await pool.query(`
                SELECT member_id, membership_no, first_name, middle_name, last_name, joined_date, is_special_member
                FROM members
                ORDER BY member_id
            `);
            const data = previewHarmonization(members);
            return res.json({
                success: true,
                summary: {
                    total: data.length,
                    ready: data.filter((row) => row.status === "ready").length,
                    unchanged: data.filter((row) => row.status === "unchanged").length,
                    review: data.filter((row) => row.status === "review").length
                },
                data,
                applied: false,
                message: "Preview only. No existing membership numbers or logins were changed."
            });
        } catch (error) {
            console.error("Membership numbering preview error:", error);
            return res.status(500).json({ success: false, message: "Unable to prepare the membership-number preview." });
        }
    }
);

router.get(
    "/imports/template",
    authenticateToken,
    requireRole("Super Administrator", "Manager", "Member Officer", "Accountant"),
    (req, res) => {
        const workbook = XLSX.utils.book_new();
        const worksheet = XLSX.utils.aoa_to_sheet([
            MEMBER_IMPORT_COLUMNS.map(([label]) => label),
            ["OS/A/20/001", "Amina", "", "Ibrahim", "08000000000", "", "female", "1985-01-15", "", "Paramilitary Officer", "Nigeria Immigration Service", "2020-01-01", "Lagos Command", "", "SI", 270000, "Example Contact", "Spouse", "08000000001", "", "", "No"]
        ]);
        worksheet["!cols"] = MEMBER_IMPORT_COLUMNS.map(([label]) => ({ wch: Math.max(label.length + 2, 16) }));
        const instructions = XLSX.utils.aoa_to_sheet([
            ["Existing Member Onboarding Template"],
            ["Purpose", "Collect each existing member's current personal, contact, employment, rank, salary, and next-of-kin information."],
            ["Required", "Membership Number, First Name, Last Name, Phone, Joined Date."],
            ["Dates", "Use YYYY-MM-DD."],
            ["Service information", "Command is the member's command or unit. Occupation and Employer are optional. Rank Code must match a configured rank."],
            ["Special retired member", "Enter Yes in Special Member for an approved retired NIS member. The DSI eligibility salary is used as the loan cap; leave personal rank, service number and salary blank."],
            ["One current record", "Provide one row per member using the member's latest verified information. Do not add promotion or transaction-history rows."],
            ["Financial history", "Do not enter loans, businesses, dividends, savings, shares, levies, benefits, orders, opening balances, or historical transaction dates."],
            ["Official source", "Financial and transaction history will be imported separately from personal ledgers and accounting books controlled by the Financial Secretary."],
            ["Posting", "Preview and staging do not create or update members. A separate approved import action will be required later."],
            ["Example rows", "Delete or replace every example row before previewing a real batch."]
        ]);
        instructions["!cols"] = [{ wch: 22 }, { wch: 110 }];
        XLSX.utils.book_append_sheet(workbook, instructions, "Instructions");
        XLSX.utils.book_append_sheet(workbook, worksheet, "Existing Members");
        const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
        res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.setHeader("Content-Disposition", "attachment; filename=existing-member-onboarding-template.xlsx");
        return res.send(buffer);
    }
);

router.post(
    "/imports/preview",
    authenticateToken,
    requireRole("Super Administrator", "Manager", "Member Officer", "Accountant"),
    memberImportUpload.single("workbook"),
    async (req, res) => {
        try {
            if (!req.file) return res.status(400).json({ success: false, message: "An onboarding .xlsx workbook is required." });
            const workbook = XLSX.read(req.file.buffer, { type: "buffer", cellDates: true });
            if (!workbook.SheetNames.includes("Existing Members")) return res.status(422).json({ success: false, message: "The Existing Members worksheet is required." });
            const sheetName = "Existing Members";
            const matrix = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, defval: null, raw: true });
            if (!matrix.length) return res.status(422).json({ success: false, message: "The onboarding worksheet is empty." });
            const headerMap = memberImportHeaderIndex(matrix[0]);
            const missingHeaders = MEMBER_IMPORT_COLUMNS.filter(([label]) => !OPTIONAL_MEMBER_IMPORT_COLUMNS.has(label) && !headerMap.has(normalizeImportHeader(label))).map(([label]) => label);
            if (missingHeaders.length) return res.status(422).json({ success: false, message: `Required template columns are missing: ${missingHeaders.join(", ")}.` });

            const [existingMembers, ranks, branches] = await Promise.all([
                pool.query("SELECT membership_no, phone, email FROM members"),
                pool.query("SELECT rank_code FROM nis_ranks WHERE is_active = TRUE"),
                pool.query("SELECT branch_code FROM branches WHERE is_active = TRUE")
            ]);
            const existingMemberships = new Set(existingMembers[0].map((row) => normalizeImportHeader(row.membership_no)));
            const existingPhones = new Set(existingMembers[0].map((row) => normalizeImportHeader(row.phone)).filter(Boolean));
            const existingEmails = new Set(existingMembers[0].map((row) => normalizeImportHeader(row.email)).filter(Boolean));
            const validRanks = new Set(ranks[0].map((row) => normalizeImportHeader(row.rank_code)));
            const validBranches = new Set(branches[0].map((row) => normalizeImportHeader(row.branch_code)));
            const seenMemberships = new Set();
            const seenPhones = new Set();
            const seenEmails = new Set();
            const rows = matrix.slice(1).map((source, index) => {
                const data = Object.fromEntries(MEMBER_IMPORT_COLUMNS.map(([label, key]) => [key, headerMap.has(normalizeImportHeader(label)) ? source[headerMap.get(normalizeImportHeader(label))] ?? "" : ""]));
                if (!headerMap.has("COMMAND")) data.branchCode = "";
                if (!Object.values(data).some((value) => String(value ?? "").trim())) return null;
                data.membershipNo = String(data.membershipNo || "").trim().toUpperCase();
                data.phone = String(data.phone || "").trim();
                data.email = String(data.email || "").trim();
                data.joinedDate = importDate(data.joinedDate);
                data.dateOfBirth = importDate(data.dateOfBirth);
                data.actualMonthlySalary = data.actualMonthlySalary === "" ? null : Number(data.actualMonthlySalary);
                data.specialMember = isSpecialMemberImport(data.specialMember, data.membershipNo);
                data.gender = String(data.gender || "").trim().toLowerCase();
                const errors = [];
                const warnings = [];
                for (const [key, label] of [["membershipNo", "Membership Number"], ["firstName", "First Name"], ["lastName", "Last Name"], ["phone", "Phone"], ["joinedDate", "Joined Date"]]) {
                    if (!String(data[key] || "").trim()) errors.push(`${label} is required.`);
                }
                if (data.membershipNo && !(data.specialMember ? /^OS\/AS\/\d{2}\/\d{3}$/.test(data.membershipNo) : /^OS\/A\/\d{2}\/\d{3}$/.test(data.membershipNo))) errors.push(data.specialMember ? "Special-member number must use OS/AS/YY/NNN." : "Membership number must use OS/A/YY/NNN.");
                if (data.gender && !["male", "female", "other", "prefer_not_to_say"].includes(data.gender)) errors.push("Gender must be Male, Female, Other, or Prefer not to say.");
                const membershipKey = normalizeImportHeader(data.membershipNo);
                const phoneKey = normalizeImportHeader(data.phone);
                const emailKey = normalizeImportHeader(data.email);
                if (membershipKey && (existingMemberships.has(membershipKey) || seenMemberships.has(membershipKey))) errors.push("Membership number already exists or is duplicated in this file.");
                if (phoneKey && (existingPhones.has(phoneKey) || seenPhones.has(phoneKey))) errors.push("Phone already exists or is duplicated in this file.");
                if (emailKey && (existingEmails.has(emailKey) || seenEmails.has(emailKey))) errors.push("Email already exists or is duplicated in this file.");
                if (membershipKey) seenMemberships.add(membershipKey);
                if (phoneKey) seenPhones.add(phoneKey);
                if (emailKey) seenEmails.add(emailKey);
                if (!data.specialMember && data.rankCode && !validRanks.has(normalizeImportHeader(data.rankCode))) errors.push("Rank Code is not configured or active.");
                if (data.branchCode && !validBranches.has(normalizeImportHeader(data.branchCode))) errors.push("Branch Code is not configured or active.");
                if (data.actualMonthlySalary !== null && (!Number.isFinite(data.actualMonthlySalary) || data.actualMonthlySalary <= 0)) errors.push("Actual Monthly Salary must be a positive amount.");
                if (data.specialMember) warnings.push("OS/AS special retired member: DSI eligibility salary cap will be used. Rank Code and Actual Monthly Salary values are not recorded as personal rank or salary.");
                else if (!data.rankCode && !data.actualMonthlySalary) warnings.push("Rank and actual salary are both missing; loan eligibility will remain unavailable.");
                if (!data.nextOfKinName || !data.nextOfKinPhone) warnings.push("Next-of-kin name or phone is incomplete.");
                return { sourceRow: index + 2, data, errors, warnings, validationStatus: errors.length ? "invalid" : warnings.length ? "review" : "valid" };
            }).filter(Boolean);
            const summary = rows.reduce((total, row) => ({
                records: total.records + 1,
                valid: total.valid + (row.validationStatus === "valid" ? 1 : 0),
                review: total.review + (row.validationStatus === "review" ? 1 : 0),
                invalid: total.invalid + (row.validationStatus === "invalid" ? 1 : 0)
            }), { records: 0, valid: 0, review: 0, invalid: 0 });
            return res.json({ success: true, fileName: req.file.originalname, sheetName, summary, rows, importState: "preview_only", financialBalancesAccepted: false, financialHistoryAccepted: false });
        } catch (error) {
            return res.status(422).json({ success: false, message: `Unable to preview the onboarding workbook: ${error.message}` });
        }
    }
);

router.get(
    "/imports/batches",
    authenticateToken,
    requireRole("Super Administrator", "Manager", "Member Officer", "Accountant"),
    async (req, res) => {
        try {
            const [rows] = await pool.query(`
                SELECT b.batch_id, b.original_file_name, b.status,
                       b.member_record_count, b.history_record_count,
                       b.valid_count, b.review_count, b.invalid_count,
                       b.created_by, b.created_at, b.reviewed_by,
                       b.reviewed_at, b.review_notes,
                       c.full_name AS created_by_name,
                       r.full_name AS reviewed_by_name
                FROM member_onboarding_batches b
                LEFT JOIN users c ON c.user_id = b.created_by
                LEFT JOIN users r ON r.user_id = b.reviewed_by
                ORDER BY b.batch_id DESC
            `);
            return res.json({ success: true, data: rows });
        } catch (error) {
            if (onboardingSchemaMissing(error)) return res.status(503).json({ success: false, migrationRequired: "backend/sql/005_member_onboarding_staging.sql", message: "Member onboarding staging tables are not installed." });
            return res.status(500).json({ success: false, message: "Unable to load onboarding batches." });
        }
    }
);

router.get(
    "/imports/batches/:batchId",
    authenticateToken,
    requireRole("Super Administrator", "Manager", "Member Officer", "Accountant"),
    async (req, res) => {
        const batchId = Number(req.params.batchId);
        if (!Number.isInteger(batchId) || batchId <= 0) return res.status(400).json({ success: false, message: "A valid onboarding batch is required." });
        try {
            const [[batchRows], [stagedRows]] = await Promise.all([
                pool.query(`
                    SELECT b.*, c.full_name AS created_by_name,
                           r.full_name AS reviewed_by_name
                    FROM member_onboarding_batches b
                    LEFT JOIN users c ON c.user_id = b.created_by
                    LEFT JOIN users r ON r.user_id = b.reviewed_by
                    WHERE b.batch_id = ?
                `, [batchId]),
                pool.query(`
                    SELECT row_id, sheet_name, row_type, source_row, membership_no,
                           payload_json, errors_json, warnings_json, validation_status
                    FROM member_onboarding_rows
                    WHERE batch_id = ?
                    ORDER BY source_row
                `, [batchId])
            ]);
            if (!batchRows.length) return res.status(404).json({ success: false, message: "Onboarding batch not found." });
            const rows = stagedRows.map((row) => ({
                ...row,
                payload: typeof row.payload_json === "string" ? JSON.parse(row.payload_json) : row.payload_json,
                errors: typeof row.errors_json === "string" ? JSON.parse(row.errors_json) : row.errors_json,
                warnings: typeof row.warnings_json === "string" ? JSON.parse(row.warnings_json) : row.warnings_json
            }));
            return res.json({ success: true, data: { batch: batchRows[0], rows } });
        } catch (error) {
            if (onboardingSchemaMissing(error)) return res.status(503).json({ success: false, migrationRequired: "backend/sql/005_member_onboarding_staging.sql", message: "Member onboarding staging tables are not installed." });
            return res.status(500).json({ success: false, message: "Unable to load staged onboarding members." });
        }
    }
);

router.post(
    "/imports/stage",
    authenticateToken,
    requireRole("Super Administrator", "Manager", "Member Officer", "Accountant"),
    memberImportUpload.single("workbook"),
    async (req, res) => {
        const connection = await pool.getConnection();
        try {
            if (!req.file) return res.status(400).json({ success: false, message: "An onboarding .xlsx workbook is required." });
            const workbook = XLSX.read(req.file.buffer, { type: "buffer", cellDates: true });
            const [existingMembers, ranks, branches] = await Promise.all([
                connection.query("SELECT membership_no, phone, email FROM members"),
                connection.query("SELECT rank_code FROM nis_ranks WHERE is_active = TRUE"),
                connection.query("SELECT branch_code FROM branches WHERE is_active = TRUE")
            ]);
            const referenceData = {
                existingMemberships: new Set(existingMembers[0].map((row) => normalizeImportHeader(row.membership_no))),
                existingPhones: new Set(existingMembers[0].map((row) => normalizeImportHeader(row.phone)).filter(Boolean)),
                existingEmails: new Set(existingMembers[0].map((row) => normalizeImportHeader(row.email)).filter(Boolean)),
                validRanks: new Set(ranks[0].map((row) => normalizeImportHeader(row.rank_code))),
                validBranches: new Set(branches[0].map((row) => normalizeImportHeader(row.branch_code)))
            };
            const stagedRows = stagingRowsFromWorkbook(workbook, referenceData);
            if (!stagedRows.length) return res.status(422).json({ success: false, message: "The workbook contains no onboarding records." });
            const memberRows = stagedRows.filter((row) => row.rowType === "member" && row.sourceRow > 1);
            const counts = stagedRows.reduce((result, row) => ({ ...result, [row.validationStatus]: result[row.validationStatus] + 1 }), { valid: 0, review: 0, invalid: 0 });
            const fileHash = crypto.createHash("sha256").update(req.file.buffer).digest("hex");
            await connection.beginTransaction();
            const [batchResult] = await connection.query(`
                INSERT INTO member_onboarding_batches
                    (original_file_name, file_sha256, member_record_count, history_record_count, valid_count, review_count, invalid_count, created_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `, [req.file.originalname, fileHash, memberRows.length, 0, counts.valid, counts.review, counts.invalid, req.user.userId]);
            for (const row of stagedRows) {
                await connection.query(`
                    INSERT INTO member_onboarding_rows
                        (batch_id, sheet_name, row_type, source_row, membership_no, payload_json, errors_json, warnings_json, validation_status)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                `, [batchResult.insertId, row.sheetName, row.rowType, row.sourceRow, row.membershipNo || null, JSON.stringify(row.payload), JSON.stringify(row.errors), JSON.stringify(row.warnings), row.validationStatus]);
            }
            await connection.commit();
            return res.status(201).json({ success: true, message: "Current member information preserved in controlled staging. No live member or financial records were created.", batchId: batchResult.insertId, summary: { members: memberRows.length, ...counts }, postingAvailable: false, financialHistoryAccepted: false });
        } catch (error) {
            await connection.rollback();
            if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, message: "This exact workbook has already been staged." });
            if (onboardingSchemaMissing(error)) return res.status(503).json({ success: false, migrationRequired: "backend/sql/005_member_onboarding_staging.sql", message: "Member onboarding staging tables are not installed." });
            return res.status(422).json({ success: false, message: `Unable to stage the onboarding workbook: ${error.message}` });
        } finally {
            connection.release();
        }
    }
);

router.post(
    "/imports/batches/:batchId/post",
    authenticateToken,
    requireRole("Super Administrator", "Manager"),
    async (req, res) => {
        const batchId = Number(req.params.batchId);
        if (!Number.isInteger(batchId) || batchId <= 0) return res.status(400).json({ success: false, message: "A valid onboarding batch is required." });
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();
            const [batches] = await connection.query(`
                SELECT batch_id, status, invalid_count
                FROM member_onboarding_batches
                WHERE batch_id = ?
                FOR UPDATE
            `, [batchId]);
            if (!batches.length) {
                await connection.rollback();
                return res.status(404).json({ success: false, message: "Onboarding batch not found." });
            }
            if (batches[0].status !== "approved") {
                await connection.rollback();
                return res.status(409).json({ success: false, message: "Only an approved, unposted onboarding batch can be posted." });
            }
            if (Number(batches[0].invalid_count) > 0) {
                await connection.rollback();
                return res.status(409).json({ success: false, message: "Batches containing invalid rows cannot be posted." });
            }
            const [stagedRows] = await connection.query(`
                SELECT row_id, source_row, payload_json, validation_status
                FROM member_onboarding_rows
                WHERE batch_id = ? AND row_type = 'member' AND source_row > 1
                ORDER BY source_row
                FOR UPDATE
            `, [batchId]);
            if (!stagedRows.length || stagedRows.some((row) => row.validation_status === "invalid")) {
                await connection.rollback();
                return res.status(409).json({ success: false, message: "The batch has no postable member rows or contains an invalid row." });
            }

            const [accountTypes] = await connection.query(`
                SELECT account_type_id, code FROM member_account_types
                WHERE code IN ('ORD_SAV', 'TGT_SAV', 'SHARES') AND is_active = TRUE
            `);
            if (accountTypes.length !== 3) throw new Error("Required member account types are not fully configured.");
            const [ranks] = await connection.query("SELECT rank_id, rank_code FROM nis_ranks WHERE is_active = TRUE");
            const rankIds = new Map(ranks.map((rank) => [normalizeImportHeader(rank.rank_code), rank.rank_id]));
            let postedCount = 0;

            for (const row of stagedRows) {
                const data = typeof row.payload_json === "string" ? JSON.parse(row.payload_json) : row.payload_json;
                const membershipNo = String(data.membershipNo || "").trim().toUpperCase();
                const specialMember = isSpecialMemberImport(data.specialMember, data.membershipNo);
                const membershipPattern = specialMember ? /^OS\/AS\/\d{2}\/\d{3}$/ : /^OS\/A\/\d{2}\/\d{3}$/;
                if (!membershipPattern.test(membershipNo)) throw new Error(`Row ${row.source_row}: membership number does not match the ${specialMember ? "OS/AS/YY/NNN" : "OS/A/YY/NNN"} format.`);
                const joinedDate = importDate(data.joinedDate);
                if (!joinedDate || !data.firstName || !data.lastName || !data.phone) throw new Error(`Row ${row.source_row}: membership number, names, phone, and joined date are required.`);
                const gender = String(data.gender || "").trim().toLowerCase();
                if (gender && !["male", "female", "other", "prefer_not_to_say"].includes(gender)) throw new Error(`Row ${row.source_row}: gender value is not supported.`);
                const rankCode = String(data.rankCode || "").trim();
                const rankId = specialMember || !rankCode ? null : rankIds.get(normalizeImportHeader(rankCode));
                if (rankCode && !specialMember && !rankId) throw new Error(`Row ${row.source_row}: rank ${rankCode} is not configured or active.`);
                const salaryValue = specialMember || data.actualMonthlySalary === null || data.actualMonthlySalary === "" ? null : Number(data.actualMonthlySalary);
                if (salaryValue !== null && (!Number.isFinite(salaryValue) || salaryValue <= 0)) throw new Error(`Row ${row.source_row}: actual monthly salary must be a positive amount.`);
                const command = String(data.command || data.branchCode || "").trim();
                const [memberResult] = await connection.query(`
                    INSERT INTO members (
                        branch_id, membership_no, is_special_member, service_number,
                        first_name, middle_name, last_name, phone, email, gender,
                        date_of_birth, first_appointment_date, address, occupation, employer,
                        command_name, joined_date, rank_id, actual_monthly_salary,
                        next_of_kin_name, next_of_kin_relationship, next_of_kin_phone,
                        next_of_kin_email, next_of_kin_address, status
                    ) VALUES (
                        NULL, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active'
                    )
                `, [
                    membershipNo, specialMember, String(data.firstName).trim(), String(data.middleName || "").trim() || null,
                    String(data.lastName).trim(), String(data.phone).trim(), String(data.email || "").trim() || null,
                    gender || null, importDate(data.dateOfBirth) || null, String(data.address || "").trim() || null,
                    String(data.occupation || "").trim() || null, String(data.employer || "").trim() || null,
                    command || null, joinedDate, rankId, salaryValue,
                    String(data.nextOfKinName || "").trim() || null, String(data.nextOfKinRelationship || "").trim() || null,
                    String(data.nextOfKinPhone || "").trim() || null, String(data.nextOfKinEmail || "").trim() || null,
                    String(data.nextOfKinAddress || "").trim() || null
                ]);
                const memberId = memberResult.insertId;
                await markOnboardingFulfilled(connection,memberId,req.user.userId,'Existing-member batch import; historical onboarding fulfilled.');
                for (const accountType of accountTypes) {
                    await connection.query(`
                        INSERT INTO member_accounts (member_id, account_type_id, account_no, opened_date, status)
                        VALUES (?, ?, ?, ?, 'active')
                    `, [memberId, accountType.account_type_id, `${membershipNo}-${accountType.code}`, joinedDate]);
                }
                await connection.query("UPDATE member_onboarding_rows SET created_member_id = ? WHERE row_id = ?", [memberId, row.row_id]);
                postedCount += 1;
            }

            await connection.query(`
                UPDATE member_onboarding_batches
                SET status = 'posted', posted_by = ?, posted_at = CURRENT_TIMESTAMP, posted_member_count = ?
                WHERE batch_id = ? AND status = 'approved'
            `, [req.user.userId, postedCount, batchId]);
            await connection.commit();
            return res.json({ success: true, message: `${postedCount} member record(s) and their standard accounts were created. No financial history or onboarding charges were posted.`, batchId, postedMembers: postedCount });
        } catch (error) {
            await connection.rollback();
            if (onboardingSchemaMissing(error)) return res.status(503).json({ success: false, migrationRequired: "backend/sql/005_member_onboarding_staging.sql", message: "Member onboarding staging tables are not installed." });
            if (error.code === "ER_BAD_FIELD_ERROR" && /is_special_member/i.test(error.message || "")) return res.status(503).json({ success: false, migrationRequired: "backend/sql/025_special_retired_members.sql", message: "Special-member classification is not installed. Apply migration 025 before posting this batch." });
            if (error.code === "ER_BAD_FIELD_ERROR" && /posted_|created_member_id/i.test(error.message || "")) return res.status(503).json({ success: false, migrationRequired: "backend/sql/026_member_onboarding_posting.sql", message: "Member onboarding posting fields are not installed." });
            if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, message: "Posting stopped because a membership number, phone, email, or account number is already in use. No members from this batch were created." });
            return res.status(422).json({ success: false, message: error.message || "Unable to post the onboarding batch." });
        } finally {
            connection.release();
        }
    }
);

router.patch(
    "/imports/batches/:batchId/review",
    authenticateToken,
    requireRole("Super Administrator", "Manager"),
    async (req, res) => {
        const status = String(req.body.status || "").toLowerCase();
        const notes = String(req.body.reviewNotes || "").trim();
        if (!["approved", "rejected"].includes(status)) return res.status(400).json({ success: false, message: "Status must be approved or rejected." });
        if (!notes) return res.status(400).json({ success: false, message: "Review notes are required." });
        try {
            const [result] = await pool.query(`
                UPDATE member_onboarding_batches
                SET status = ?, reviewed_by = ?, reviewed_at = CURRENT_TIMESTAMP, review_notes = ?
                WHERE batch_id = ? AND status = 'staged'
                  AND (? = 'rejected' OR invalid_count = 0)
            `, [status, req.user.userId, notes, Number(req.params.batchId), status]);
            if (!result.affectedRows) return res.status(409).json({ success: false, message: "Batch was already reviewed, was not found, or contains invalid rows that prevent approval." });
            return res.json({ success: true, message: `Onboarding batch ${status}. Approval does not post records into live tables.`, postingAvailable: false });
        } catch (error) {
            if (onboardingSchemaMissing(error)) return res.status(503).json({ success: false, migrationRequired: "backend/sql/005_member_onboarding_staging.sql", message: "Member onboarding staging tables are not installed." });
            return res.status(500).json({ success: false, message: "Unable to review onboarding batch." });
        }
    }
);
/*
|--------------------------------------------------------------------------
| NIS RANK OPTIONS
|--------------------------------------------------------------------------
|
| GET /api/members/options/ranks
|
*/

router.get(
    "/options/ranks",
    authenticateToken,
    requireRole(
        "Super Administrator",
        "Manager",
        "Accountant",
        "Member Officer"
    ),
    async (req, res) => {

        const connection =
            await pool.getConnection();

        try {

            const [rows] =
                await connection.query(
                    `
                    SELECT
                        rank_id,
                        rank_code,
                        rank_name,
                        eligibility_salary

                    FROM nis_ranks

                    ORDER BY
                        eligibility_salary,
                        rank_id
                    `
                );


            return res.json({
                success: true,

                ranks:
                    rows.map(
                        rank => ({
                            rankId:
                                rank.rank_id,

                            rankCode:
                                rank.rank_code,

                            rankName:
                                rank.rank_name,

                            eligibilitySalary:
                                Number(
                                    rank.eligibility_salary
                                )
                        })
                    )
            });


        } catch (error) {

            console.error(
                "Rank options error:",
                error
            );

            return res.status(500).json({
                success: false,

                message:
                    error.message ||
                    "Unable to load NIS ranks."
            });

        } finally {

            connection.release();
        }
    }
);
/*
|--------------------------------------------------------------------------
| MEMBER RECORD PROFILE
|--------------------------------------------------------------------------
*/

const memberRecordViewRoles = [
    "Super Administrator", "Manager", "Member Officer",
    "General Secretary", "Assistant General Secretary", "Financial Secretary"
];
const memberRecordEditRoles = [
    "Super Administrator", "Manager", "Member Officer", "General Secretary"
];

router.get(
    "/:memberId/profile",
    authenticateToken,
    requireRole(...memberRecordViewRoles),
    async (req, res) => {
        try {
            const memberId = Number(req.params.memberId);
            if (!Number.isInteger(memberId) || memberId <= 0) {
                return res.status(400).json({ success: false, message: "A valid member ID is required." });
            }
            const [rows] = await pool.query(`
                SELECT m.member_id, m.membership_no, m.service_number,
                       m.first_name, m.middle_name, m.last_name, m.phone, m.email,
                       m.gender, m.date_of_birth, m.first_appointment_date,
                       m.joined_date, m.command_name, m.address, m.status,
                       m.rank_id, m.actual_monthly_salary, m.is_special_member,
                       m.next_of_kin_name, m.next_of_kin_relationship,
                       m.next_of_kin_phone, m.next_of_kin_email, m.next_of_kin_address,
                       r.rank_code, r.rank_name, b.branch_id, b.branch_code, b.branch_name
                FROM members m
                LEFT JOIN nis_ranks r ON r.rank_id = m.rank_id
                LEFT JOIN branches b ON b.branch_id = m.branch_id
                WHERE m.member_id = ?
                LIMIT 1
            `, [memberId]);
            if (!rows.length) return res.status(404).json({ success: false, message: "Member not found." });
            const member = rows[0];
            const dateValue = (value) => value instanceof Date ? value.toISOString().slice(0, 10) : value;
            return res.json({
                success: true,
                canEdit: (req.user.roles || []).some((role) => memberRecordEditRoles.includes(role)),
                canEditJoiningDate: (req.user.roles || []).some((role) => ["Super Administrator", "Financial Secretary"].includes(role)),
                canCorrectMembershipNumber: (req.user.roles || []).includes("Super Administrator"),
                member: {
                    memberId: member.member_id, membershipNo: member.membership_no,
                    serviceNumber: member.service_number, firstName: member.first_name,
                    middleName: member.middle_name, lastName: member.last_name,
                    phone: member.phone, email: member.email, gender: member.gender,
                    dateOfBirth: dateValue(member.date_of_birth),
                    dateOfFirstAppointment: dateValue(member.first_appointment_date),
                    joinedDate: dateValue(member.joined_date), command: member.command_name,
                    address: member.address, status: member.status,
                    rankId: member.rank_id, rankCode: member.rank_code, rankName: member.rank_name,
                    specialMember: Boolean(member.is_special_member),
                    actualMonthlySalary: member.actual_monthly_salary,
                    branchId: member.branch_id, branchCode: member.branch_code, branchName: member.branch_name,
                    nextOfKinName: member.next_of_kin_name,
                    nextOfKinRelationship: member.next_of_kin_relationship,
                    nextOfKinPhone: member.next_of_kin_phone,
                    nextOfKinEmail: member.next_of_kin_email,
                    nextOfKinAddress: member.next_of_kin_address
                }
            });
        } catch (error) {
            console.error("Member profile error:", error);
            return res.status(500).json({ success: false, message: "Unable to retrieve the member record." });
        }
    }
);

router.patch(
    "/:memberId/profile",
    authenticateToken,
    requireRole(...memberRecordEditRoles),
    async (req, res) => {
        let connection;
        try {
            const memberId = Number(req.params.memberId);
            if (!Number.isInteger(memberId) || memberId <= 0) {
                return res.status(400).json({ success: false, message: "A valid member ID is required." });
            }
            const fields = [
                "serviceNumber", "firstName", "middleName", "lastName", "phone", "email", "gender",
                "dateOfBirth", "dateOfFirstAppointment", "command", "address",
                "nextOfKinName", "nextOfKinRelationship", "nextOfKinPhone", "nextOfKinEmail", "nextOfKinAddress"
            ];
            const data = Object.fromEntries(fields.map((field) => [field, typeof req.body[field] === "string" ? req.body[field].trim() : req.body[field]]));
            const [memberTypeRows] = await pool.query("SELECT is_special_member FROM members WHERE member_id = ? LIMIT 1", [memberId]);
            if (!memberTypeRows.length) return res.status(404).json({ success: false, message: "Member not found." });
            const specialMember = Boolean(memberTypeRows[0].is_special_member);
            const required = ["firstName", "lastName", "phone", "gender", "dateOfBirth", "command", "address", "nextOfKinName", "nextOfKinRelationship", "nextOfKinPhone", "nextOfKinAddress"];
            if (!specialMember) required.push("serviceNumber", "dateOfFirstAppointment");
            if (required.some((field) => !data[field])) {
                return res.status(400).json({ success: false, message: "Complete all required personal, service and next-of-kin fields." });
            }
            connection = await pool.getConnection();
            await connection.beginTransaction();
            const [result] = await connection.query(`
                UPDATE members SET
                    service_number = ?, first_name = ?, middle_name = ?, last_name = ?,
                    phone = ?, email = ?, gender = ?, date_of_birth = ?,
                    first_appointment_date = ?, command_name = ?, address = ?,
                    next_of_kin_name = ?, next_of_kin_relationship = ?, next_of_kin_phone = ?,
                    next_of_kin_email = ?, next_of_kin_address = ?
                WHERE member_id = ?
            `, [
                data.serviceNumber, data.firstName, data.middleName || null, data.lastName,
                data.phone, data.email || null, data.gender, data.dateOfBirth,
                data.dateOfFirstAppointment, data.command, data.address,
                data.nextOfKinName, data.nextOfKinRelationship, data.nextOfKinPhone,
                data.nextOfKinEmail || null, data.nextOfKinAddress, memberId
            ]);
            if (!result.affectedRows) {
                await connection.rollback();
                return res.status(404).json({ success: false, message: "Member not found." });
            }
            await connection.query(
                "INSERT INTO member_profile_change_log (member_id, changed_by, changed_fields) VALUES (?, ?, ?)",
                [memberId, req.user.userId, JSON.stringify(fields)]
            );
            await connection.commit();
            return res.json({ success: true, message: "Member record updated successfully." });
        } catch (error) {
            if (connection) await connection.rollback();
            console.error("Member profile update error:", error);
            if (error.code === "ER_DUP_ENTRY") {
                return res.status(409).json({ success: false, message: "The service number, phone or email is already assigned to another member." });
            }
            return res.status(500).json({ success: false, message: "Unable to update the member record." });
        } finally {
            if (connection) connection.release();
        }
    }
);

router.get("/:memberId/profile/photo", authenticateToken, requireRole(...memberRecordViewRoles), async (req, res) => {
    try {
        const [rows] = await pool.query("SELECT profile_photo_data, profile_photo_mime_type FROM members WHERE member_id = ? LIMIT 1", [Number(req.params.memberId)]);
        if (!rows.length || !rows[0].profile_photo_data) return res.status(404).json({ success: false, message: "Profile photo not found." });
        res.type(rows[0].profile_photo_mime_type || "image/jpeg");
        return res.send(rows[0].profile_photo_data);
    } catch (error) {
        return res.status(500).json({ success: false, message: "Unable to retrieve the profile photo." });
    }
});

router.patch("/:memberId/membership-number", authenticateToken, requireRole("Super Administrator"), async (req, res) => {
    const memberId = Number(req.params.memberId);
    const requestedNumber = String(req.body?.membershipNo || "").trim().toUpperCase().replace(/\s+/g, "");
    const reason = String(req.body?.reason || "").trim();
    if (!Number.isInteger(memberId) || memberId <= 0) {
        return res.status(400).json({ success: false, message: "A valid member ID is required." });
    }
    if (requestedNumber.length > 32 || !/^OS\/(?:A|AS)\/\d{2}\/\d{3}$/.test(requestedNumber)) {
        return res.status(400).json({ success: false, message: "Use the full membership number in OS/A/YY/NNN or OS/AS/YY/NNN format." });
    }
    if (reason.length < 8 || reason.length > 500) {
        return res.status(400).json({ success: false, message: "Enter a correction reason between 8 and 500 characters." });
    }

    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [members] = await connection.query(
            "SELECT member_id, membership_no, is_special_member FROM members WHERE member_id = ? FOR UPDATE",
            [memberId]
        );
        if (!members.length) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: "Member not found." });
        }
        const currentNumber = String(members[0].membership_no || "").toUpperCase();
        const specialNumber = requestedNumber.startsWith("OS/AS/");
        if (Boolean(members[0].is_special_member) !== specialNumber) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: "The membership number prefix must match this member’s membership type." });
        }
        if (requestedNumber === currentNumber) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: "The member already has that membership number." });
        }

        const [oldAliasOwners] = await connection.query(
            "SELECT member_id FROM member_membership_aliases WHERE membership_no_alias = ? AND member_id <> ? LIMIT 1 FOR UPDATE",
            [currentNumber, memberId]
        );
        if (oldAliasOwners.length) {
            await connection.rollback();
            return res.status(409).json({ success: false, message: "The current number is already retained as another member’s login alias. Resolve the alias before correcting this record." });
        }
        const [numberOwners] = await connection.query(
            "SELECT member_id FROM members WHERE membership_no = ? AND member_id <> ? LIMIT 1 FOR UPDATE",
            [requestedNumber, memberId]
        );
        if (numberOwners.length) {
            await connection.rollback();
            return res.status(409).json({ success: false, message: "That full membership number is already assigned to another member." });
        }
        const [aliasOwners] = await connection.query(
            "SELECT member_id FROM member_membership_aliases WHERE membership_no_alias = ? AND member_id <> ? LIMIT 1 FOR UPDATE",
            [requestedNumber, memberId]
        );
        if (aliasOwners.length) {
            await connection.rollback();
            return res.status(409).json({ success: false, message: "That number is still retained as another member’s login alias. Resolve the alias before reassigning it." });
        }
        const [usernameOwners] = await connection.query(
            "SELECT member_id FROM member_portal_accounts WHERE username = ? AND member_id <> ? LIMIT 1 FOR UPDATE",
            [requestedNumber, memberId]
        );
        if (usernameOwners.length) {
            await connection.rollback();
            return res.status(409).json({ success: false, message: "That number is already used as another member’s portal username." });
        }

        const [accounts] = await connection.query(
            "SELECT account_no FROM member_accounts WHERE member_id = ? AND account_no LIKE CONCAT(?, '%') FOR UPDATE",
            [memberId, currentNumber]
        );
        const proposedAccountNumbers = accounts.map(({ account_no }) => {
            const number = String(account_no);
            return `${requestedNumber}${number.slice(currentNumber.length)}`;
        });
        if (proposedAccountNumbers.length) {
            const placeholders = proposedAccountNumbers.map(() => "?").join(",");
            const [accountOwners] = await connection.query(
                `SELECT member_id FROM member_accounts WHERE account_no IN (${placeholders}) AND member_id <> ? LIMIT 1 FOR UPDATE`,
                [...proposedAccountNumbers, memberId]
            );
            if (accountOwners.length) {
                await connection.rollback();
                return res.status(409).json({ success: false, message: "Changing this number would duplicate another member’s account number." });
            }
        }

        await connection.query(
            "INSERT IGNORE INTO member_membership_aliases (member_id, membership_no_alias) VALUES (?, ?)",
            [memberId, currentNumber]
        );
        await connection.query(
            "UPDATE member_accounts SET account_no = CONCAT(?, SUBSTRING(account_no, CHAR_LENGTH(?) + 1)) WHERE member_id = ? AND account_no LIKE CONCAT(?, '%')",
            [requestedNumber, currentNumber, memberId, currentNumber]
        );
        await connection.query("UPDATE member_portal_accounts SET username = ? WHERE member_id = ?", [requestedNumber, memberId]);
        await connection.query("UPDATE members SET membership_no = ? WHERE member_id = ?", [requestedNumber, memberId]);
        await connection.query(
            "INSERT INTO member_profile_change_log (member_id, changed_by, changed_fields) VALUES (?, ?, ?)",
            [memberId, req.user.userId, JSON.stringify({ membershipNumber: { from: currentNumber, to: requestedNumber }, reason })]
        );
        await connection.commit();
        return res.json({
            success: true,
            membershipNo: requestedNumber,
            message: `Membership number corrected from ${currentNumber} to ${requestedNumber}. Linked account numbers and portal username were updated.`
        });
    } catch (error) {
        await connection.rollback();
        console.error("Membership number correction error:", error);
        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({ success: false, message: "The new membership or linked account number is already in use. No changes were saved." });
        }
        if (error.code === "ER_NO_SUCH_TABLE") {
            return res.status(503).json({ success: false, message: "Membership alias or profile audit tables are not installed. Ask the database administrator to apply the required member profile migrations." });
        }
        return res.status(500).json({ success: false, message: "Unable to correct the membership number. No changes were saved." });
    } finally {
        connection.release();
    }
});

router.patch("/:memberId/joining-date", authenticateToken, requireRole("Super Administrator", "Financial Secretary"), async (req, res) => {
    const memberId = Number(req.params.memberId);
    const joinedDate = String(req.body.joinedDate || "").trim();
    if (!Number.isInteger(memberId) || memberId <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(joinedDate)) {
        return res.status(400).json({ success: false, message: "A valid member and Date Joined Cooperative are required." });
    }
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [rows] = await connection.query("SELECT member_id, membership_no, joined_date, is_special_member FROM members WHERE member_id = ? FOR UPDATE", [memberId]);
        if (!rows.length) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: "Member not found." });
        }
        const currentMembershipNo = rows[0].membership_no;
        const serialMatch = String(currentMembershipNo || "").match(/(\d+)$/);
        if (!serialMatch || Number(serialMatch[1]) < 1 || Number(serialMatch[1]) > 999) {
            await connection.rollback();
            return res.status(409).json({ success: false, message: "This member number has no valid serial. Run and review number harmonization first." });
        }
        const proposedMembershipNo = formatMembershipNumber(joinedDate, Number(serialMatch[1]), Boolean(rows[0].is_special_member));
        const [duplicates] = await connection.query("SELECT member_id FROM members WHERE membership_no = ? AND member_id <> ? LIMIT 1", [proposedMembershipNo, memberId]);
        if (duplicates.length) {
            await connection.rollback();
            return res.status(409).json({ success: false, message: "The resulting membership number is already assigned to another member." });
        }
        if (proposedMembershipNo !== currentMembershipNo) {
            await connection.query("INSERT IGNORE INTO member_membership_aliases (member_id, membership_no_alias) VALUES (?, ?)", [memberId, currentMembershipNo]);
            await connection.query(`UPDATE member_accounts SET account_no = CONCAT(?, SUBSTRING(account_no, CHAR_LENGTH(?) + 1)) WHERE member_id = ? AND account_no LIKE CONCAT(?, '%')`, [proposedMembershipNo, currentMembershipNo, memberId, currentMembershipNo]);
            await connection.query("UPDATE member_portal_accounts SET username = ? WHERE member_id = ?", [proposedMembershipNo, memberId]);
        }
        await connection.query("UPDATE members SET joined_date = ?, membership_no = ? WHERE member_id = ?", [joinedDate, proposedMembershipNo, memberId]);
        await connection.query("INSERT INTO member_profile_change_log (member_id, changed_by, changed_fields) VALUES (?, ?, ?)", [memberId, req.user.userId, JSON.stringify(["joinedDate", "membershipNo"])]);
        await connection.commit();
        return res.json({ success: true, membershipNo: proposedMembershipNo, joinedDate, message: "Date joined and linked membership identifiers updated successfully." });
    } catch (error) {
        await connection.rollback();
        console.error("Joining date update error:", error);
        return res.status(500).json({ success: false, message: error.message || "Unable to update the joining date." });
    } finally { connection.release(); }
});

router.post("/numbering-harmonization/apply", authenticateToken, requireRole("Super Administrator"), async (req, res) => {
    if (req.body.confirmation !== "HARMONIZE") return res.status(400).json({ success: false, message: "Explicit harmonization confirmation is required." });
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [members] = await connection.query("SELECT member_id, membership_no, first_name, middle_name, last_name, joined_date, is_special_member FROM members ORDER BY member_id FOR UPDATE");
        const preview = previewHarmonization(members);
        const blocked = preview.filter((row) => row.status === "review");
        if (blocked.length) {
            await connection.rollback();
            return res.status(409).json({ success: false, message: "Resolve preview exceptions before harmonization.", data: blocked });
        }
        let changed = 0;
        for (const row of preview.filter((item) => item.status === "ready")) {
            await connection.query("INSERT IGNORE INTO member_membership_aliases (member_id, membership_no_alias) VALUES (?, ?)", [row.memberId, row.currentMembershipNo]);
            await connection.query(`UPDATE member_accounts SET account_no = CONCAT(?, SUBSTRING(account_no, CHAR_LENGTH(?) + 1)) WHERE member_id = ? AND account_no LIKE CONCAT(?, '%')`, [row.proposedMembershipNo, row.currentMembershipNo, row.memberId, row.currentMembershipNo]);
            await connection.query("UPDATE member_portal_accounts SET username = ? WHERE member_id = ?", [row.proposedMembershipNo, row.memberId]);
            await connection.query("UPDATE members SET membership_no = ? WHERE member_id = ?", [row.proposedMembershipNo, row.memberId]);
            changed += 1;
        }
        await connection.commit();
        return res.json({ success: true, changed, message: `${changed} membership record(s) harmonized successfully.` });
    } catch (error) {
        await connection.rollback();
        console.error("Membership harmonization error:", error);
        return res.status(500).json({ success: false, message: error.message || "Unable to harmonize membership numbers." });
    } finally { connection.release(); }
});

/*
|--------------------------------------------------------------------------
| UPDATE MEMBER RANK / SALARY
|--------------------------------------------------------------------------
|
| PATCH /api/members/:memberId/eligibility
|
*/

router.patch(
    "/:memberId/eligibility",
    authenticateToken,
    requireRole(
        "Super Administrator",
        "Manager"
    ),
    async (req, res) => {

        const connection =
            await pool.getConnection();

        try {

            await connection.beginTransaction();


            const memberId =
                Number(
                    req.params.memberId
                );

            const rankId =
                Number(
                    req.body.rankId
                );

            const actualMonthlySalary =
                req.body.actualMonthlySalary ===
                    null ||
                req.body.actualMonthlySalary ===
                    "" ||
                req.body.actualMonthlySalary ===
                    undefined

                    ? null

                    : Number(
                        req.body.actualMonthlySalary
                    );


            if (
                !memberId ||
                !rankId
            ) {

                await connection.rollback();

                return res.status(400).json({
                    success: false,

                    message:
                        "Valid member ID and rank ID are required."
                });
            }


            if (
                actualMonthlySalary !== null &&
                (
                    !Number.isFinite(
                        actualMonthlySalary
                    ) ||
                    actualMonthlySalary <= 0
                )
            ) {

                await connection.rollback();

                return res.status(400).json({
                    success: false,

                    message:
                        "Actual monthly salary must be greater than zero."
                });
            }


            /*
             * Confirm member.
             */

            const [memberRows] =
                await connection.query(
                    `
                    SELECT
                        member_id,
                        membership_no,
                        first_name,
                        last_name

                    FROM members

                    WHERE member_id = ?

                    FOR UPDATE
                    `,
                    [memberId]
                );


            if (
                memberRows.length === 0
            ) {

                await connection.rollback();

                return res.status(404).json({
                    success: false,

                    message:
                        "Member not found."
                });
            }


            /*
             * Confirm rank.
             */

            const [rankRows] =
                await connection.query(
                    `
                    SELECT
                        rank_id,
                        rank_code,
                        rank_name,
                        eligibility_salary

                    FROM nis_ranks

                    WHERE rank_id = ?

                    LIMIT 1
                    `,
                    [rankId]
                );


            if (
                rankRows.length === 0
            ) {

                await connection.rollback();

                return res.status(404).json({
                    success: false,

                    message:
                        "Selected NIS rank was not found."
                });
            }


            const member =
                memberRows[0];

            const rank =
                rankRows[0];


            await connection.query(
                `
                UPDATE members

                SET
                    rank_id = ?,
                    actual_monthly_salary = ?

                WHERE member_id = ?
                `,
                [
                    rankId,
                    actualMonthlySalary,
                    memberId
                ]
            );


            await connection.commit();


            return res.json({
                success: true,

                message:
                    "Member rank and salary configuration updated successfully.",

                member: {
                    memberId:
                        member.member_id,

                    membershipNo:
                        member.membership_no,

                    memberName:
                        `${member.first_name} ${member.last_name}`,

                    rankId:
                        rank.rank_id,

                    rankCode:
                        rank.rank_code,

                    rankName:
                        rank.rank_name,

                    eligibilitySalary:
                        Number(
                            rank.eligibility_salary
                        ),

                    actualMonthlySalary,

                    applicableSalary:
                        actualMonthlySalary !== null
                            ? actualMonthlySalary
                            : Number(
                                rank.eligibility_salary
                            )
                }
            });


        } catch (error) {

            await connection.rollback();

            console.error(
                "Member eligibility update error:",
                error
            );

            return res.status(500).json({
                success: false,

                message:
                    error.message ||
                    "Unable to update member eligibility configuration."
            });

        } finally {

            connection.release();
        }
    }
);

module.exports = router;
