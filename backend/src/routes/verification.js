const express = require("express");
const pool = require("../db");

const router = express.Router();


/*
|--------------------------------------------------------------------------
| PUBLIC RECEIPT VERIFICATION
|--------------------------------------------------------------------------
|
| GET /api/verify/receipt/:receiptNo
|
| Public endpoint.
| Returns only limited verification information.
|
*/

router.get(
    "/receipt/:receiptNo",
    async (req, res) => {

        const connection =
            await pool.getConnection();

        try {

            const receiptNo =
                String(
                    req.params.receiptNo || ""
                ).trim();


            if (
                !receiptNo
            ) {

                return res.status(400).json({
                    success: false,
                    message:
                        "Receipt number is required."
                });
            }


            const [rows] =
                await connection.query(
                    `
                    SELECT
                        r.receipt_id,
                        r.receipt_no,

                        DATE_FORMAT(
                            r.receipt_date,
                            '%Y-%m-%d'
                        ) AS receipt_date,

                        r.amount,
                        r.status,

                        m.membership_no,
                        m.first_name,
                        m.last_name,

                        pm.name AS payment_method_name

                    FROM receipts r

                    LEFT JOIN members m
                        ON m.member_id =
                           r.member_id

                    JOIN payment_methods pm
                        ON pm.payment_method_id =
                           r.payment_method_id

                    WHERE r.receipt_no = ?

                    LIMIT 1
                    `,
                    [receiptNo]
                );


            if (
                rows.length === 0
            ) {

                return res.status(404).json({
                    success: false,
                    valid: false,
                    message:
                        "Receipt not found."
                });
            }


            const receipt =
                rows[0];


            const valid =
                receipt.status ===
                "posted";


            return res.json({
                success: true,

                valid,

                receipt: {
                    receiptNo:
                        receipt.receipt_no,

                    membershipNo:
                        receipt.membership_no,

                    memberName:
                        `${receipt.first_name || ""} ${receipt.last_name || ""}`.trim(),

                    receiptDate:
                        receipt.receipt_date,

                    amount:
                        Number(
                            receipt.amount
                        ),

                    paymentMethod:
                        receipt.payment_method_name,

                    status:
                        receipt.status
                }
            });


        } catch (error) {

            console.error(
                "Receipt verification error:",
                error
            );


            return res.status(500).json({
                success: false,
                valid: false,

                message:
                    error.message ||
                    "Unable to verify receipt."
            });


        } finally {

            connection.release();
        }
    }
);


module.exports = router;