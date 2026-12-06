import type { Server as SocketIOServer } from 'socket.io';

class RealtimeBus {
  private io: SocketIOServer | null = null;

  attach(io: SocketIOServer): void {
    this.io = io;
  }

  emit(event: string, payload: Record<string, unknown>): void {
    if (!this.io) return;
    this.io.emit(event, payload);
  }
}

export const realtimeBus = new RealtimeBus();
