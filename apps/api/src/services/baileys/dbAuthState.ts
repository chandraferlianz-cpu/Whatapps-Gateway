import {
  BufferJSON,
  initAuthCreds,
  proto,
  type AuthenticationCreds,
  type AuthenticationState,
  type SignalDataTypeMap,
} from '@whiskeysockets/baileys';
import { decryptText, encryptText } from '../../utils/crypto.js';
import { prisma } from '../prisma.js';

async function readKey(sessionId: string, keyId: string): Promise<unknown | null> {
  const row = await prisma.sessionAuthKey.findUnique({
    where: { sessionId_keyId: { sessionId, keyId } },
  });
  if (!row) return null;
  const plain = decryptText(row.encryptedValue);
  return JSON.parse(plain, BufferJSON.reviver);
}

async function writeKey(sessionId: string, keyId: string, value: unknown): Promise<void> {
  const serialized = JSON.stringify(value, BufferJSON.replacer);
  const encryptedValue = encryptText(serialized);
  await prisma.sessionAuthKey.upsert({
    where: { sessionId_keyId: { sessionId, keyId } },
    create: { sessionId, keyId, encryptedValue },
    update: { encryptedValue },
  });
}

async function removeKey(sessionId: string, keyId: string): Promise<void> {
  await prisma.sessionAuthKey.deleteMany({
    where: { sessionId, keyId },
  });
}

export async function clearSessionAuthState(sessionId: string): Promise<void> {
  await prisma.sessionAuthKey.deleteMany({ where: { sessionId } });
}

export async function usePrismaAuthState(
  sessionId: string
): Promise<{ state: AuthenticationState; saveCreds: () => Promise<void> }> {
  const storedCreds = (await readKey(sessionId, 'creds')) as AuthenticationCreds | null;
  const creds: AuthenticationCreds = storedCreds ?? initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
          const data: { [id: string]: SignalDataTypeMap[T] } = {};
          const keyIds = ids.map((id) => `${type}-${id}`);

          const rows = await prisma.sessionAuthKey.findMany({
            where: {
              sessionId,
              keyId: { in: keyIds },
            },
          });

          const rowMap = new Map(rows.map((r) => [r.keyId, r.encryptedValue]));

          for (const id of ids) {
            const encrypted = rowMap.get(`${type}-${id}`);
            if (!encrypted) continue;
            let value = JSON.parse(decryptText(encrypted), BufferJSON.reviver);
            if (type === 'app-state-sync-key' && value) {
              value = proto.Message.AppStateSyncKeyData.fromObject(value);
            }
            data[id] = value;
          }

          return data;
        },
        set: async (data) => {
          const tasks: Promise<void>[] = [];
          for (const category of Object.keys(data) as Array<keyof SignalDataTypeMap>) {
            const categoryData = data[category];
            if (!categoryData) continue;
            for (const id of Object.keys(categoryData)) {
              const value = categoryData[id];
              const keyId = `${category}-${id}`;
              if (value) {
                tasks.push(writeKey(sessionId, keyId, value));
              } else {
                tasks.push(removeKey(sessionId, keyId));
              }
            }
          }
          await Promise.all(tasks);
        },
      },
    },
    saveCreds: async () => {
      await writeKey(sessionId, 'creds', creds);
    },
  };
}
