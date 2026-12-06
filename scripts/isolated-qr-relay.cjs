// Binds only to loopback; the harness passes the address of its own disposable container.
const net = require('node:net');
const destination = process.argv[2];
if (net.isIP(destination) !== 4) process.exit(1);
const server = net.createServer((client) => {
  const upstream = net.createConnection({ host: destination, port: 3000 });
  client.on('error', () => upstream.destroy());
  upstream.on('error', () => client.destroy());
  client.pipe(upstream).pipe(client);
});
server.on('error', () => process.exit(1));
server.listen(0, '127.0.0.1', () => process.stdout.write(`${server.address().port}\n`));
