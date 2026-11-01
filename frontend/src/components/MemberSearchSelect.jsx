import { useEffect, useMemo, useRef, useState } from "react";

const memberIdOf = (member) => member.member_id || member.memberId;
const memberNoOf = (member) => member.membership_no || member.membershipNo || "";
const memberNameOf = (member) => member.memberName || [
    member.first_name || member.firstName,
    member.middle_name || member.middleName,
    member.last_name || member.lastName,
].filter(Boolean).join(" ").trim();
const labelOf = (member) => `${memberNoOf(member)} · ${memberNameOf(member)}`;

function MemberSearchSelect({ members = [], value = "", onChange, disabled = false, required = true }) {
    const [query, setQuery] = useState("");
    const [open, setOpen] = useState(false);
    const rootRef = useRef(null);
    const previousValueRef = useRef(value);
    const selectedMember = members.find((member) => String(memberIdOf(member)) === String(value));

    useEffect(() => {
        if (value) {
            previousValueRef.current = value;
            if (selectedMember) setQuery(labelOf(selectedMember));
        } else if (previousValueRef.current) {
            previousValueRef.current = "";
            setQuery("");
        }
    }, [value, selectedMember]);

    useEffect(() => {
        const closeOnOutsideClick = (event) => {
            if (!rootRef.current?.contains(event.target)) setOpen(false);
        };
        document.addEventListener("mousedown", closeOnOutsideClick);
        return () => document.removeEventListener("mousedown", closeOnOutsideClick);
    }, []);

    const matches = useMemo(() => {
        const search = query.trim().toLocaleLowerCase();
        const filtered = !search ? members : members.filter((member) => {
            const searchable = [labelOf(member), member.phone, member.email]
                .filter(Boolean).join(" ").toLocaleLowerCase();
            return searchable.includes(search);
        });
        return filtered.slice(0, 30);
    }, [members, query]);

    const choose = (member) => {
        onChange(String(memberIdOf(member)));
        setQuery(labelOf(member));
        setOpen(false);
    };

    return <div className="member-search-select" ref={rootRef}>
        <input
            type="search"
            className="member-search-input"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls="member-search-options"
            autoComplete="off"
            required={required && !value}
            disabled={disabled}
            placeholder="Type member name or membership number"
            value={query}
            onFocus={() => setOpen(true)}
            onChange={(event) => {
                setQuery(event.target.value);
                setOpen(true);
                if (value) {
                    previousValueRef.current = "";
                    onChange("");
                }
            }}
            onKeyDown={(event) => {
                if (event.key === "Escape") setOpen(false);
                if (event.key === "Enter" && open && matches.length === 1) {
                    event.preventDefault();
                    choose(matches[0]);
                }
            }}
        />
        {open && !disabled && <div className="member-search-options" id="member-search-options" role="listbox">
            {matches.length ? matches.map((member) => <button
                type="button"
                role="option"
                aria-selected={String(memberIdOf(member)) === String(value)}
                key={memberIdOf(member)}
                onClick={() => choose(member)}
            >
                <strong>{memberNameOf(member)}</strong>
                <span>{memberNoOf(member)}{member.phone ? ` · ${member.phone}` : ""}</span>
            </button>) : <p>No matching members found.</p>}
        </div>}
    </div>;
}

export default MemberSearchSelect;
