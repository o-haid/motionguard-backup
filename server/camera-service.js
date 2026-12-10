import { cameraRoutes, cameraSockets, startPhoneServer } from './cameras.js';
import { listen, serviceApp } from './service.js';

const app = serviceApp('cameras');
const stopSessions = cameraRoutes(app);
const server = listen(app,'cameras');
const sockets = cameraSockets(server);
const stopPhone = process.env.MG_PHONE_SERVER === 'false' ? () => {} : startPhoneServer();
const shutdown = () => {
  stopSessions();
  stopPhone();
  for (const socket of sockets.clients) socket.terminate();
  sockets.close();
  server.close();
};
process.on('SIGINT',shutdown);
process.on('SIGTERM',shutdown);
