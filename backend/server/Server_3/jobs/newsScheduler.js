const cron = require("node-cron");
const {
  crawlCryptoNews
} = require("../services/newsCrawler.service");

module.exports = function startNewsScheduler(jobs) {
  jobs.cron(cron, "0 * * * *", async () => {
    console.log("Running scheduled news crawl...");

    try {
      await crawlCryptoNews();
      console.log("Hourly news crawl completed");
    } catch (err) {
      console.error("News crawl failed:");
    }
  });
};
