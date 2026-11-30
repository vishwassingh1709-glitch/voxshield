import { io } from 'socket.io-client';

const URL = import.meta.env.DEV ? 'http://localhost:5000' : window.location.origin;

export const socket = io(URL, {
  transports: ['websocket', 'polling'],
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000
});