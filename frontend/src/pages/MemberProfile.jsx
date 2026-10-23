import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import api from "../api/api";
import DashboardLayout from "../layouts/DashboardLayout";

function MemberProfile() {
    const { memberId } = useParams();
    const navigate = useNavigate();
    const [record, setRecord] = useState(null);
    const [form, setForm] = useState(null);
    const [photoUrl, setPhotoUrl] = useState("");
    const [editing, setEditing] = useState(false);
    const [busy, setBusy] = useState(true);
    const [message, setMessage] = useState("");
    const [editingJoiningDate, setEditingJoiningDate] = useState(false);
    const [joiningDate, setJoiningDate] = useState("");
    const [editingMembershipNumber, setEditingMembershipNumber] = useState(false);
    const [membershipNumber, setMembershipNumber] = useState("");
    const [membershipNumberReason, setMembershipNumberReason] = useState("");

    const load = async () => {
        setBusy(true); setMessage("");
        try {
            const { data } = await api.get(`/members/${memberId}/profile`);
            setRecord(data); setForm(data.member); setJoiningDate(data.member.joinedDate || ""); setMembershipNumber(data.member.membershipNo || "");
            try {
                const photo = await api.get(`/members/${memberId}/profile/photo`, { responseType: "blob" });
                setPhotoUrl((old) => { if (old) URL.revokeObjectURL(old); return URL.createObjectURL(photo.data); });
            } catch (error) { if (error.response?.status !== 404) throw error; }
        } catch (error) { setMessage(error.response?.data?.message || "Unable to load the member profile."); }
        finally { setBusy(false); }
    };
    useEffect(() => { load(); return () => { if (photoUrl) URL.revokeObjectURL(photoUrl); }; }, [memberId]);
    const update = ({ target: { name, value } }) => setForm((current) => ({ ...current, [name]: value }));
    const save = async (event) => {
        event.preventDefault(); setBusy(true); setMessage("");
        try { const { data } = await api.patch(`/members/${memberId}/profile`, form); setMessage(data.message); setEditing(false); await load(); }
        catch (error) { setMessage(error.response?.data?.message || "Unable to update the member record."); setBusy(false); }
    };
    const saveJoiningDate = async (event) => {
        event.preventDefault(); setBusy(true); setMessage("");
        try {
            const { data } = await api.patch(`/members/${memberId}/joining-date`, { joinedDate: joiningDate });
            setMessage(data.message); setEditingJoiningDate(false); await load();
        } catch (error) { setMessage(error.response?.data?.message || "Unable to update the joining date."); setBusy(false); }
    };
    const saveMembershipNumber = async (event) => {
        event.preventDefault();
        if (!window.confirm(`Change ${member.membershipNo} to ${membershipNumber}? This updates linked account numbers and the member portal username.`)) return;
        setBusy(true); setMessage("");
        try {
            const { data } = await api.patch(`/members/${memberId}/membership-number`, { membershipNo: membershipNumber, reason: membershipNumberReason });
            setMessage(data.message); setEditingMembershipNumber(false); setMembershipNumberReason(""); await load();
        } catch (error) { setMessage(error.response?.data?.message || "Unable to correct the membership number."); setBusy(false); }
    };
    const field = (label, name, options = {}) => <label className={`payment-field ${options.full ? "loan-field-full" : ""}`}><span>{label}{options.required ? " *" : ""}</span>{options.textarea ? <textarea rows="3" name={name} required={options.required} value={form[name] || ""} onChange={update} /> : <input type={options.type || "text"} name={name} required={options.required} disabled={options.disabled} value={form[name] || ""} onChange={update} />}{options.note && <small>{options.note}</small>}</label>;

    if (busy && !record) return <DashboardLayout><div className="page-message">Loading member profile...</div></DashboardLayout>;
    if (!record) return <DashboardLayout><div className="dashboard-error"><p>{message}</p></div></DashboardLayout>;
    const member = record.member;
    return <DashboardLayout>
        <div className="page-header"><div><button className="back-button" onClick={() => navigate(`/members/${memberId}`)}>← Financial Record</button><span className="section-eyebrow">Official member profile</span><h2>{[member.firstName, member.middleName, member.lastName].filter(Boolean).join(" ")}</h2><p>{member.membershipNo}</p></div>{record.canEdit && !editing && <button className="primary-button" onClick={() => setEditing(true)}>Edit Member Information</button>}</div>
        {message && <div className="form-alert">{message}</div>}
        {record.canEditJoiningDate && editingJoiningDate && <form className="dashboard-panel" onSubmit={saveJoiningDate}><div className="panel-header"><div><span className="section-eyebrow">Financial membership</span><h3>Approve or Correct Date Joined</h3><p>Use the date the person first committed money into the cooperative purse. The membership-number year will update automatically.</p></div></div><div className="form-grid"><label className="payment-field"><span>Date Joined Cooperative *</span><input type="date" required value={joiningDate} onChange={(event) => setJoiningDate(event.target.value)} /></label></div><div className="payment-form-actions"><button type="button" className="table-action-button" onClick={() => { setJoiningDate(member.joinedDate || ""); setEditingJoiningDate(false); }}>Cancel</button><button className="primary-button" disabled={busy}>{busy ? "Updating..." : "Approve Date Joined"}</button></div></form>}
        {record.canCorrectMembershipNumber && editingMembershipNumber && <form className="dashboard-panel" onSubmit={saveMembershipNumber}><div className="panel-header"><div><span className="section-eyebrow">Administrator correction</span><h3>Correct Membership Number</h3><p>This updates the member’s linked account numbers and portal username as one transaction. The previous full number is retained as this member’s login alias. It does not change the joining date, financial history, or staged onboarding batch.</p></div></div><div className="form-grid"><label className="payment-field"><span>New full membership number *</span><input required maxLength="32" pattern="OS/(A|AS)/[0-9]{2}/[0-9]{3}" title="Use OS/A/YY/NNN or OS/AS/YY/NNN" value={membershipNumber} onChange={(event) => setMembershipNumber(event.target.value.toUpperCase())} /></label><label className="payment-field loan-field-full"><span>Reason for correction *</span><textarea rows="3" required minLength="8" maxLength="500" value={membershipNumberReason} onChange={(event) => setMembershipNumberReason(event.target.value)} placeholder="For example: correcting a duplicate serial number; the approved number is OS/A/26/089." /></label></div><div className="payment-form-actions"><button type="button" className="table-action-button" onClick={() => { setMembershipNumber(member.membershipNo || ""); setMembershipNumberReason(""); setEditingMembershipNumber(false); }}>Cancel</button><button className="primary-button" disabled={busy}>{busy ? "Saving correction..." : "Save Membership Number"}</button></div></form>}
        {!editing ? <div className="dashboard-panel">
            <div className="panel-header"><div><span className="section-eyebrow">Identity</span><h3>Personal and service record</h3></div><div className="member-profile-photo">{photoUrl ? <img src={photoUrl} alt={`${member.firstName} passport`} /> : <span>{member.firstName?.[0]}{member.lastName?.[0]}</span>}<small>{photoUrl ? "Member passport" : "No passport uploaded"}</small></div></div>
            {(record.canEditJoiningDate || record.canCorrectMembershipNumber) && <div className="report-actions">{record.canEditJoiningDate && <button type="button" className="table-action-button" onClick={() => setEditingJoiningDate(true)}>Modify Date Joined</button>}{record.canCorrectMembershipNumber && <button type="button" className="table-action-button" onClick={() => { setMembershipNumber(member.membershipNo || ""); setEditingMembershipNumber(true); }}>Correct Membership Number</button>}</div>}
            <div className="business-price-grid">
                {[['Membership Number',member.membershipNo],['Membership Type',member.specialMember ? 'Special retired member · DSI eligibility cap' : 'Standard'],['Service Number',member.serviceNumber],['Phone / WhatsApp',member.phone],['Email',member.email],['Gender',member.gender],['Date of Birth',member.dateOfBirth],['First Appointment',member.dateOfFirstAppointment],['Joined Cooperative',member.joinedDate],['Command',member.command],['Rank',member.rankName],['Residential Address',member.address]].map(([label,value]) => <div key={label}><span>{label}</span><strong>{value || '—'}</strong></div>)}
            </div>
            <div className="panel-header"><div><span className="section-eyebrow">Emergency contact</span><h3>Next of kin</h3></div></div>
            <div className="business-price-grid">{[['Name',member.nextOfKinName],['Relationship',member.nextOfKinRelationship],['Phone',member.nextOfKinPhone],['Email',member.nextOfKinEmail],['Address',member.nextOfKinAddress]].map(([label,value]) => <div key={label}><span>{label}</span><strong>{value || '—'}</strong></div>)}</div>
        </div> : <form className="dashboard-panel" onSubmit={save}>
            <div className="panel-header"><div><h3>Edit Member Information</h3><p>Membership number, joining date and financial balances are protected.</p></div></div>
            <div className="form-grid">
                {field('Membership Number','membershipNo',{disabled:true})}{field('Service Number','serviceNumber',{required:!member.specialMember})}{field('First Name','firstName',{required:true})}{field('Middle Name','middleName')}{field('Last Name','lastName',{required:true})}{field('Phone / WhatsApp','phone',{required:true,type:'tel'})}{field('Email','email',{type:'email'})}{field('Gender','gender',{required:true})}{field('Date of Birth','dateOfBirth',{required:true,type:'date'})}{!member.specialMember && field('First Appointment','dateOfFirstAppointment',{required:true,type:'date'})}{field('Date Joined','joinedDate',{type:'date',disabled:true,note:'Locked because it determines the membership-number year.'})}{field('Command','command',{required:true})}{field('Residential Address','address',{required:true,textarea:true,full:true})}
            </div><div className="panel-header"><div><h3>Next of kin</h3></div></div><div className="form-grid">{field('Name','nextOfKinName',{required:true})}{field('Relationship','nextOfKinRelationship',{required:true})}{field('Phone','nextOfKinPhone',{required:true,type:'tel'})}{field('Email','nextOfKinEmail',{type:'email'})}{field('Address','nextOfKinAddress',{required:true,textarea:true,full:true})}</div>
            <div className="payment-form-actions"><button type="button" className="table-action-button" onClick={() => { setForm(record.member); setEditing(false); }}>Cancel</button><button className="primary-button" disabled={busy}>{busy ? 'Saving...' : 'Save Member Information'}</button></div>
        </form>}
    </DashboardLayout>;
}
export default MemberProfile;
