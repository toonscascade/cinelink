import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import type { Session } from '@supabase/supabase-js';
import type { Command, DeviceSummary } from '@cinelink/protocol';
import { TabBar, type PhoneTab } from '../components/ui';
import { fetchDevices, getAccessToken, unpairDevice } from '../core/api';
import { errorMessage } from '../core/format';
import { randomId } from '../core/ids';
import { extractPairCode } from '../core/pairing';
import { PhoneRealtime, type CommandOutcome, type ConnectionStatus } from '../core/phone-realtime';
import { supabase } from '../core/supabase';
import { colors } from '../core/theme';
import { DevicesScreen } from './DevicesScreen';
import { HistoryScreen } from './HistoryScreen';
import { PairScreen } from './PairScreen';
import { RemoteScreen } from './RemoteScreen';
import { SettingsScreen } from './SettingsScreen';

type Route =
  | { name: 'tabs'; tab: PhoneTab }
  | { name: 'remote'; deviceId: string }
  | { name: 'pair'; initialCode?: string };

function usePhoneRealtime(onUnauthorized: () => void) {
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [devices, setDevices] = useState<DeviceSummary[]>([]);
  const realtimeRef = useRef<PhoneRealtime | null>(null);
  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;

  useEffect(() => {
    const realtime = new PhoneRealtime({
      getToken: getAccessToken,
      onStatus: (next) => {
        setStatus(next);
        if (next === 'unauthorized') onUnauthorizedRef.current();
      },
      onDevices: setDevices,
      onDeviceState: (deviceId, state) =>
        setDevices((current) =>
          current.map((device) => (device.id === deviceId ? { ...device, state } : device)),
        ),
      onPresence: (deviceId, online) =>
        setDevices((current) =>
          current.map((device) => (device.id === deviceId ? { ...device, online } : device)),
        ),
      createRequestId: randomId,
    });
    realtimeRef.current = realtime;
    realtime.start();
    return () => {
      realtime.stop();
      realtimeRef.current = null;
    };
  }, []);

  const sendCommand = useCallback(
    (deviceId: string, command: Command): Promise<CommandOutcome> =>
      realtimeRef.current?.sendCommand(deviceId, command) ??
      Promise.resolve({ ok: false, error: 'OFFLINE' }),
    [],
  );

  const refreshDevices = useCallback(async () => {
    try {
      setDevices(await fetchDevices());
    } catch {
      // The WebSocket snapshot remains authoritative when REST fails.
    }
  }, []);

  const removeDevice = useCallback(async (deviceId: string): Promise<string | null> => {
    try {
      await unpairDevice(deviceId);
      setDevices((current) => current.filter((device) => device.id !== deviceId));
      return null;
    } catch (error) {
      return errorMessage(error);
    }
  }, []);

  return { status, devices, sendCommand, refreshDevices, removeDevice };
}

export function PhoneApp({
  session,
  onSessionExpired,
}: {
  session: Session;
  onSessionExpired: () => void;
}) {
  const { status, devices, sendCommand, refreshDevices, removeDevice } = usePhoneRealtime(onSessionExpired);
  const [route, setRoute] = useState<Route>({ name: 'tabs', tab: 'devices' });

  useEffect(() => {
    const openFromUrl = (url: string | null | undefined) => {
      if (!url || !url.toLowerCase().startsWith('cinelink://')) return;
      const code = extractPairCode(url);
      if (code) setRoute({ name: 'pair', initialCode: code });
    };
    void Linking.getInitialURL()
      .then(openFromUrl)
      .catch(() => {});
    const subscription = Linking.addEventListener('url', ({ url }) => openFromUrl(url));
    return () => subscription.remove();
  }, []);

  const signOut = useCallback(async () => {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut();
    if (error) await supabase.auth.signOut({ scope: 'local' });
  }, []);

  if (route.name === 'pair') {
    return (
      <PairScreen
        key={route.initialCode ?? 'manual'}
        initialCode={route.initialCode}
        onBack={() => setRoute({ name: 'tabs', tab: 'devices' })}
        onPaired={(device) => {
          void refreshDevices();
          setRoute({ name: 'remote', deviceId: device.id });
        }}
      />
    );
  }

  if (route.name === 'remote') {
    return (
      <RemoteScreen
        device={devices.find((item) => item.id === route.deviceId)}
        status={status}
        sendCommand={sendCommand}
        onBack={() => setRoute({ name: 'tabs', tab: 'devices' })}
      />
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.content}>
        {route.tab === 'devices' ? (
          <DevicesScreen
            devices={devices}
            status={status}
            onPair={() => setRoute({ name: 'pair' })}
            onOpen={(deviceId) => setRoute({ name: 'remote', deviceId })}
            onRefresh={refreshDevices}
            onUnpair={removeDevice}
          />
        ) : null}
        {route.tab === 'history' ? (
          <HistoryScreen
            devices={devices}
            status={status}
            sendCommand={sendCommand}
            onOpened={(deviceId) => setRoute({ name: 'remote', deviceId })}
          />
        ) : null}
        {route.tab === 'settings' ? (
          <SettingsScreen
            email={session.user.email ?? ''}
            status={status}
            onSignOut={() => void signOut()}
          />
        ) : null}
      </View>
      <TabBar tab={route.tab} onChange={(tab) => setRoute({ name: 'tabs', tab })} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    flex: 1,
  },
});
