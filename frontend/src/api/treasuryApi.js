
import api from "./api";

const treasuryApi = {

    async getEligibleReversalTransactions(filters = {}) {
        const { data } = await api.get(
            "/treasury/reversals/eligible-transactions",
            { params: filters }
        );

        return data.data;
    },


    // Treasury reversal workflow

    async getReversalRequests(filters = {}) {
        const { data } = await api.get(
            "/treasury/reversals",
            { params: filters }
        );

        return data.data;
    },

    async getReversalDetails(id) {
        const { data } = await api.get(
            `/treasury/reversals/${id}`
        );

        return data.data;
    },

    async requestReversal(payload) {
        const { data } = await api.post(
            "/treasury/reversals",
            payload
        );

        return data;
    },

    async approveReversal(id, payload) {
        const { data } = await api.post(
            `/treasury/reversals/${id}/approve`,
            payload
        );

        return data;
    },

    async rejectReversal(id, payload) {
        const { data } = await api.post(
            `/treasury/reversals/${id}/reject`,
            payload
        );

        return data;
    },

    async getCashBook(startDate, endDate) {
        const { data } = await api.get(
            "/treasury/cash-book",
            {
                params: {
                    startDate,
                    endDate
                }
            }
        );

        return data.data;
    },
    async downloadCashBookExcel(startDate, endDate) {
    	const response = await api.get(
        	"/treasury/cash-book/excel",
        	{
            	params: {
                startDate,
                endDate
            	},
            	responseType: "blob"
        	}
    	);

    	return response.data;
    },
    async getDashboard() {
        const { data } = await api.get("/treasury/dashboard");
        return data.data;
    },

    async getTransactions() {
        const { data } = await api.get("/treasury/transactions");
        return data.data;
    },

    async getCategories() {
        const { data } = await api.get("/treasury/categories");
        return data.data;
    },

    async getBankAccounts() {
        const { data } = await api.get("/treasury/bank-accounts");
        return data.data;
    },

    async recordWithdrawal(payload) {
        const { data } = await api.post(
            "/treasury/withdrawals", payload
        );
        return data;
    },

    async recordExpense(payload) {
        const { data } = await api.post(
            "/treasury/expenses", payload
        );
        return data;
    },

    async recordBankReturn(payload) {
        const { data } = await api.post(
            "/treasury/bank-returns", payload
        );
        return data;
    },

    async reviewTransaction(id, payload) {
        const { data } = await api.post(
            `/treasury/transactions/${id}/review`,
            payload
        );
        return data;
    },

    async getTransactionReviews(id) {
        const { data } = await api.get(
            `/treasury/transactions/${id}/reviews`
        );
        return data.data;
    },

    async getReconciliations() {
        const { data } = await api.get(
            "/treasury/reconciliations"
        );
        return data.data;
    },

    async submitReconciliation(payload) {
        const { data } = await api.post(
            "/treasury/reconciliations", payload
        );
        return data;
    },

    async verifyReconciliation(id, payload) {
        const { data } = await api.post(
            `/treasury/reconciliations/${id}/verify`,
            payload
        );
        return data;
    },

    async downloadCashBookPdf(startDate, endDate) {
    const response = await api.get(
        "/treasury/cash-book/pdf",
        {
            params: {
                startDate,
                endDate
            },
            responseType: "blob"
        }
    );

        return response.data;
    },
async getFinancialAnalysis(startDate, endDate) {
    const { data } = await api.get(
        "/treasury/financial-analysis",
        {
            params: {
                startDate,
                endDate
            }
        }
    );

    return data.data;
},

async getReportingPeriods() {
    const { data } = await api.get(
        "/treasury/reporting-periods"
    );

    return data.data;
},

};

export default treasuryApi;
