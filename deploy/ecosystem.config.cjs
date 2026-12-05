module.exports = {
  apps: [{
    name: 'keyora-api',
    script: 'dist/main.js',
    exec_mode: 'fork',
    instances: 1,
    kill_timeout: 30000,
    wait_ready: false,
    autorestart: true,
    max_memory_restart: '768M',
    env: { NODE_ENV: 'production', HOST: '127.0.0.1' }
  }]
};
