// Local setup check for Node 24. Read only the four base files, never print values.
const fs = require('node:fs')
const path = require('node:path')
const { parseEnv } = require('node:util')
const root = path.resolve(__dirname, '..')
const paths = {
  core: 'backend/server',
  gateway: 'backend/server/Server_3',
  ml: 'backend/server/ml_service',
  web: 'frontend'
}
const problems = []
const config = {}
for (const [service, dir] of Object.entries(paths)) {
  const file = path.join(root, dir, '.env')
  if (fs.existsSync(file + '.local')) {
    console.warn(dir + '/.env.local may override these values.')
  }
  try {
    config[service] = parseEnv(fs.readFileSync(file, 'utf8'))
  } catch {
    problems.push('Missing or unreadable ' + dir + '/.env. See docs/INSTALL.md section 3.')
  }
}
function finish() {
  if (problems.length) {
    for (const problem of problems) console.error('- ' + problem)
    process.exitCode = 1
  } else console.log('Base configuration checks passed. Database connectivity and shell overrides are separate checks.')
}
if (problems.length) return finish()
const { core, gateway, ml, web } = config
function requireKeys(service, keys) {
  for (const key of keys.split(' ')) {
    if (!config[service][key]?.trim()) problems.push(paths[service] + '/.env needs ' + key)
  }
}
requireKeys('core', 'MYSQL_HOST MYSQL_DATABASE MYSQL_USER MYSQL_PASSWORD MONGO_URI JWT_ACCESS_SECRET JWT_REFRESH_SECRET INTERNAL_EXECUTOR_KEY KYC_DOC_NUMBER_SALT KYC_DOC_ENC_KEY_BASE64 ML_SERVICE_API_KEY MARKET_DATA_SERVICE_API_KEY ML_SERVICE_URL MARKET_DATA_SERVICE_URL CORS_ORIGINS')
requireKeys('gateway', 'SERVER3_MONGO_URI PERSON_A_BASE_URL CORS_ORIGINS')
requireKeys('ml', 'MARKET_DATA_SERVICE_URL')
requireKeys('web', 'VITE_API_A_BASE_URL VITE_API_C_BASE_URL')
for (const [name, others] of Object.entries({
  JWT_ACCESS_SECRET: ['gateway'], INTERNAL_EXECUTOR_KEY: ['gateway'],
  ML_SERVICE_API_KEY: ['ml'], MARKET_DATA_SERVICE_API_KEY: ['gateway', 'ml'],
  MARKET_DATA_SERVICE_URL: ['ml']
})) {
  for (const service of others) {
    if (core[name] !== config[service][name]) problems.push(name + ' must match in core and ' + service)
  }
}
const secrets = ['JWT_ACCESS_SECRET','JWT_REFRESH_SECRET','ML_SERVICE_API_KEY','MARKET_DATA_SERVICE_API_KEY','INTERNAL_EXECUTOR_KEY','KYC_DOC_NUMBER_SALT'].map(k => core[k]).filter(Boolean)
if (new Set(secrets).size !== secrets.length) problems.push('Use distinct JWT, service and KYC secrets.')
if (Buffer.from(core.KYC_DOC_ENC_KEY_BASE64 || '', 'base64').length !== 32) problems.push('KYC_DOC_ENC_KEY_BASE64 must decode to 32 bytes.')
if (!core.KYC_FILE_KEY_DIR && !core.KYC_FILE_KEYCHAIN_SERVICE) problems.push('Set KYC_FILE_KEY_DIR or KYC_FILE_KEYCHAIN_SERVICE.')
if (core.KYC_FILE_KEY_DIR && path.isAbsolute(core.KYC_FILE_KEY_DIR)) {
  const keyFile = path.join(core.KYC_FILE_KEY_DIR, 'v' + (core.KYC_FILE_KEY_VERSION || '1') + '.key')
  try {
    if (fs.statSync(keyFile).size !== 32) problems.push('The current file wrapping key must be 32 raw bytes.')
  } catch { problems.push('Current file wrapping key unavailable. Check KYC_FILE_KEY_DIR and version.') }
}
for (const key of Object.keys(web)) {
  if (!['VITE_API_A_BASE_URL','VITE_API_C_BASE_URL','VITE_ML_REPLAY_UTC'].includes(key)) problems.push('Unexpected frontend variable. Keep only the public settings in frontend/.env.example.')
}
if (gateway.PERSON_A_BASE_URL !== web.VITE_API_A_BASE_URL) problems.push('Check the core URL in Server_3 and frontend.')
if (core.MARKET_DATA_SERVICE_URL !== web.VITE_API_C_BASE_URL) problems.push('Check the gateway URL in core and frontend.')
finish()
