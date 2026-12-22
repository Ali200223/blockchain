const path = require("node:path");
const dotenv = require("dotenv");

// Existing process settings win, then private macOS overrides, then the original file.
const root = path.resolve(__dirname, "../..");
const files = [".env.local", ".env"].map(name => path.join(root, name));
dotenv.config({ path: files, quiet: true });
