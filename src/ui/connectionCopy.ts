import type { ConnState } from '../chain/client.ts';

/** The one connection table (UI-19 5.1): the top bar badge, the Status row, and the card line while no controller exists. */
export function connectionCopy(conn: ConnState | undefined): {
  badge: 'network.connection.connected' | 'network.connection.connecting' | 'network.connection.reconnecting' | 'network.connection.offline' | 'network.connection.wrongNetwork';
  status: 'status.conn.connected' | 'conn.connecting' | 'conn.offline' | 'conn.wrongNetwork';
  card: 'conn.preparing' | 'conn.connecting' | 'conn.offline' | 'conn.wrongNetwork';
} {
  switch (conn) {
    case 'connected': return { badge: 'network.connection.connected', status: 'status.conn.connected', card: 'conn.preparing' };
    case 'reconnecting': return { badge: 'network.connection.reconnecting', status: 'conn.offline', card: 'conn.offline' };
    case 'offline': return { badge: 'network.connection.offline', status: 'conn.offline', card: 'conn.offline' };
    case 'wrong-network': return { badge: 'network.connection.wrongNetwork', status: 'conn.wrongNetwork', card: 'conn.wrongNetwork' };
    default: return { badge: 'network.connection.connecting', status: 'conn.connecting', card: 'conn.connecting' };
  }
}
