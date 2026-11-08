export const MEMBER_SORT_OPTIONS = [
    ["membership_asc", "Member number: lowest first"],
    ["membership_desc", "Member number: highest first"],
    ["name_asc", "Name: A to Z"],
    ["name_desc", "Name: Z to A"],
    ["newest", "Newest added first"],
    ["oldest", "Oldest added first"],
];
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const membership = member => String(member.membership_no || member.membershipNo || "");
const name = member => member.memberName || [member.first_name || member.firstName, member.middle_name || member.middleName, member.last_name || member.lastName].filter(Boolean).join(" ");
const id = member => Number(member.member_id || member.memberId || 0);
const sequence = member => {
    const suffix = membership(member).split("/").pop();
    return /^\d+$/.test(suffix) ? Number(suffix) : null;
};
export function sortMembers(members, sort = "membership_asc") {
    return [...members].sort((a, b) => {
        let result;
        if (sort === "newest" || sort === "oldest") result = (id(a) - id(b)) * (sort === "newest" ? -1 : 1);
        else if (sort === "name_asc" || sort === "name_desc") result = collator.compare(name(a), name(b)) * (sort === "name_desc" ? -1 : 1);
        else {
            const aSequence = sequence(a), bSequence = sequence(b);
            if (aSequence === null && bSequence !== null) return 1;
            if (bSequence === null && aSequence !== null) return -1;
            result = ((aSequence ?? 0) - (bSequence ?? 0) || collator.compare(membership(a), membership(b))) * (sort === "membership_desc" ? -1 : 1);
        }
        return result || collator.compare(membership(a), membership(b)) || id(a) - id(b);
    });
}
