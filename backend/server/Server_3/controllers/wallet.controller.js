const { parseCents } = require("../../src/modules/wallet/money");
const { sendGatewayError } = require("../services/gatewayError");
const personAGateway = require("../services/personA.gateway");

function tokenFromReq(req) {
  return req.headers.authorization || "";
}

exports.getBalance = async (req, res) => {
    const utoken = req.auth?.token;
  try {
    const data = await personAGateway.walletBalance({ token: utoken });
    if (!data?.ok) {
      return res.status(502).json({ message: "Wallet balance proxy failed" });
    }
    res.json({ balance: data.balance });
  } catch (err) {
    return sendGatewayError(res, err);
  }
};

exports.getTransactions = async (req, res) => {
    const utoken = req.auth?.token;
  try {
    const data = await personAGateway.walletTransactions({ token: utoken, limit: 200 });
    if (!data?.ok) {
      return res.status(502).json({ message: "Wallet transactions proxy failed" });
    }
    // Keep Person C legacy response shape: array
    res.json(data.items || []);
  } catch (err) {
    return sendGatewayError(res, err);
  }
};

exports.deposit = async (req, res) => {
    const utoken = req.auth?.token;
  try {
    const { amount, source, referenceId } = req.body;

    const cents = parseCents(amount);
    if (cents === null || cents < 100n) {
      return res.status(400).json({ message: "Invalid deposit amount" });
    }

    const data = await personAGateway.walletDeposit({
      token: utoken,
      amount,
      requestId: req.headers["x-request-id"],
      source: source || "Unknown",
      referenceId,
    });

    if (!data?.ok) {
      return res.status(400).json({ message: "Deposit failed" });
    }

    res.json({ message: "Deposit successful", balance: data.balance });
  } catch (err) {
    return sendGatewayError(res, err);
  }
};

exports.withdraw = async (req, res) => {
    const utoken = req.auth?.token;
  try {
    const { amount, referenceId } = req.body;

    const cents = parseCents(amount);
    if (cents === null || cents < 100n) {
      return res.status(400).json({ message: "Invalid withdrawal amount" });
    }

    const data = await personAGateway.walletWithdraw({
      token: utoken,
      amount,
      requestId: req.headers["x-request-id"],
      referenceId,
    });

    if (!data?.ok) {
      // Keep legacy-ish messages
      const msg = String(data?.error || "Withdraw failed");
      if (msg.toLowerCase().includes("insufficient")) {
        return res.status(400).json({ message: "Insufficient wallet balance" });
      }
      if (msg.toLowerCase().includes("bank")) {
        return res.status(400).json({ message: "No withdrawal bank account configured" });
      }
      return res.status(400).json({ message: "Withdraw failed" });
    }

    res.json({ message: "Withdraw successful", balance: data.balance });
  } catch (err) {
    return sendGatewayError(res, err);
  }
};
