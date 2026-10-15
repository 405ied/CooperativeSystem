const express = require("express");
const crypto = require("crypto");
const bcrypt = require("bcrypt");
const pool = require("../db");
const { sendPasswordResetEmail } = require("../services/email");
const router = express.Router();

const genericMessage = "If the account details match an active account, a password-reset email will be sent.";
const hashToken = token => crypto.createHash("sha256").update(token).digest("hex");

router.post("/request", async (req, res) => {
    const accountType = String(req.body?.accountType || "").toLowerCase();
    const identifier = String(req.body?.identifier || "").trim();
    if (!['staff','member'].includes(accountType) || !identifier) return res.status(400).json({ success:false, message:"Account type and username, membership number, or email are required." });
    try {
        let account;
        if (accountType === 'staff') {
            const [rows] = await pool.query(`SELECT user_id AS account_id, email, full_name AS account_name
                FROM users WHERE status='active' AND (LOWER(username)=LOWER(?) OR LOWER(email)=LOWER(?)) LIMIT 1`, [identifier, identifier]);
            account = rows[0];
        } else {
            const [rows] = await pool.query(`SELECT mpa.member_portal_account_id AS account_id, m.email,
                CONCAT_WS(' ',m.first_name,m.middle_name,m.last_name) AS account_name
                FROM member_portal_accounts mpa JOIN members m ON m.member_id=mpa.member_id
                LEFT JOIN member_membership_aliases mma ON mma.member_id=m.member_id
                WHERE mpa.status IN ('active','locked') AND m.status='active'
                  AND (LOWER(mpa.username)=LOWER(?) OR LOWER(m.membership_no)=LOWER(?) OR LOWER(mma.membership_no_alias)=LOWER(?) OR LOWER(m.email)=LOWER(?)) LIMIT 1`,
            [identifier,identifier,identifier,identifier]); account=rows[0];
        }
        if (!account?.email) return res.json({ success:true, message:genericMessage });
        const [recent] = await pool.query(`SELECT password_reset_token_id FROM password_reset_tokens
            WHERE account_type=? AND account_id=? AND created_at > DATE_SUB(NOW(), INTERVAL 2 MINUTE) LIMIT 1`, [accountType,account.account_id]);
        if (recent.length) return res.json({ success:true, message:genericMessage });
        const rawToken=crypto.randomBytes(32).toString('hex');
        await pool.query("UPDATE password_reset_tokens SET used_at=NOW() WHERE account_type=? AND account_id=? AND used_at IS NULL",[accountType,account.account_id]);
        await pool.query(`INSERT INTO password_reset_tokens (account_type,account_id,email,token_hash,expires_at,requested_ip)
            VALUES (?,?,?,?,DATE_ADD(NOW(),INTERVAL 30 MINUTE),?)`,[accountType,account.account_id,account.email,hashToken(rawToken),req.ip]);
        const frontend=String(process.env.FRONTEND_URL || "https://cooperative-system-6mnn.vercel.app").replace(/\/$/,"");
        await sendPasswordResetEmail({to:account.email,name:account.account_name,resetUrl:`${frontend}/reset-password?type=${accountType}&token=${rawToken}`});
        return res.json({success:true,message:genericMessage});
    } catch(error) {
        console.error("Password reset request error:",error.message);
        if(error.code==='EMAIL_NOT_CONFIGURED') return res.status(503).json({success:false,message:error.message});
        return res.status(500).json({success:false,message:"Unable to process password recovery right now."});
    }
});

router.post("/reset", async (req,res)=>{
    const accountType=String(req.body?.accountType||'').toLowerCase(); const token=String(req.body?.token||''); const password=String(req.body?.newPassword||'');
    const minimum=accountType==='staff'?12:8;
    if(!['staff','member'].includes(accountType)||token.length!==64||password.length<minimum) return res.status(400).json({success:false,message:`Enter a valid reset link and a password of at least ${minimum} characters.`});
    const connection=await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [tokens]=await connection.query(`SELECT password_reset_token_id,account_id FROM password_reset_tokens
            WHERE account_type=? AND token_hash=? AND used_at IS NULL AND expires_at>NOW() FOR UPDATE`,[accountType,hashToken(token)]);
        if(!tokens.length){await connection.rollback();return res.status(400).json({success:false,message:"This reset link is invalid, expired, or already used."});}
        const passwordHash=await bcrypt.hash(password,12); const item=tokens[0];
        if(accountType==='staff') await connection.query("UPDATE users SET password_hash=?,must_change_password=0,password_changed_at=NOW(),session_version=session_version+1 WHERE user_id=? AND status='active'",[passwordHash,item.account_id]);
        else await connection.query(`UPDATE member_portal_accounts SET password_hash=?,must_change_password=0,password_changed_at=NOW(),failed_login_attempts=0,locked_until=NULL,status='active',session_version=session_version+1 WHERE member_portal_account_id=?`,[passwordHash,item.account_id]);
        await connection.query("UPDATE password_reset_tokens SET used_at=NOW() WHERE password_reset_token_id=?",[item.password_reset_token_id]);
        await connection.commit(); return res.json({success:true,message:"Password reset successfully. You can now sign in."});
    } catch(error){await connection.rollback();console.error("Password reset error:",error);return res.status(500).json({success:false,message:"Unable to reset password."});}
    finally{connection.release();}
});

module.exports=router;
