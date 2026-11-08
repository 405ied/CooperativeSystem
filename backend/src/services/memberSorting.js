const sequence = "CAST(SUBSTRING_INDEX(m.membership_no, '/', -1) AS UNSIGNED)";
const missing = "CASE WHEN SUBSTRING_INDEX(m.membership_no, '/', -1) REGEXP '^[0-9]+$' THEN 0 ELSE 1 END ASC";
const orders = {
    membership_asc: `${missing}, ${sequence} ASC, m.membership_no ASC, m.member_id ASC`,
    membership_desc: `${missing}, ${sequence} DESC, m.membership_no DESC, m.member_id ASC`,
    name_asc: "m.first_name ASC, m.middle_name ASC, m.last_name ASC, m.membership_no ASC, m.member_id ASC",
    name_desc: "m.first_name DESC, m.middle_name DESC, m.last_name DESC, m.membership_no ASC, m.member_id ASC",
    newest: "m.member_id DESC",
    oldest: "m.member_id ASC",
};
function memberOrderBy(sort = "membership_asc") {
    return Object.prototype.hasOwnProperty.call(orders, sort) ? orders[sort] : null;
}
module.exports = { memberOrderBy };
