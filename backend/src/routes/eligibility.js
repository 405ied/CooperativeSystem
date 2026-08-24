const express = require("express");
const pool = require("../db");

const {
    authenticateToken
} = require("../middleware/auth");

const {
    getMemberEligibility
} = require("../services/eligibility");

const router =
    express.Router();

router.get(
    "/members/:memberId",
    authenticateToken,
    async (req, res) => {

        const connection =
            await pool.getConnection();

        try {

            const memberId =
                Number(
                    req.params.memberId
                );

            const eligibility =
                await getMemberEligibility(
                    connection,
                    memberId
                );

            return res.json({
                success: true,
                eligibility
            });

        } catch (error) {

            console.error(
                "Eligibility error:",
                error
            );

            return res.status(400).json({
                success: false,
                message:
                    error.message
            });

        } finally {
            connection.release();
        }
    }
);

module.exports = router;