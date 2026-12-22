const portfolioSnapshot = require("../services/portfolioSnapshot");
const { sendGatewayError } = require("../services/gatewayError");

exports.getPortfolio = async (req, res) => {
  try {
    res.json(await portfolioSnapshot(req.auth.token));
  } catch (err) {
    return sendGatewayError(res, err);
  }
};
