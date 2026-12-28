import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { StatusBar } from 'expo-status-bar';
import { BrandMark } from '../components/ui';
import { colors } from '../core/theme';
import { TvPairScreen } from './TvPairScreen';
import { TvPlayerScreen } from './TvPlayerScreen';

const DEVICE_TOKEN_KEY = 'cinelink.deviceToken';

type Phase =
  | { name: 'boot' }
  | { name: 'pairing' }
  | { name: 'player'; deviceToken: string };

/** Android TV entry point: pairs once, stores the device token, then runs the player full-time. */
export function TvApp() {
  const [phase, setPhase] = useState<Phase>({ name: 'boot' });

  useEffect(() => {
    let cancelled = false;
    SecureStore.getItemAsync(DEVICE_TOKEN_KEY)
      .then((token) => {
        if (cancelled) return;
        setPhase(token ? { name: 'player', deviceToken: token } : { name: 'pairing' });
      })
      .catch(() => {
        if (!cancelled) setPhase({ name: 'pairing' });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handlePaired = useCallback(async (token: string) => {
    try {
      await SecureStore.setItemAsync(DEVICE_TOKEN_KEY, token);
    } catch {
      // The token is still valid for this session; pairing will be needed again after a restart.
    }
    setPhase({ name: 'player', deviceToken: token });
  }, []);

  const handleUnpaired = useCallback(async () => {
    try {
      await SecureStore.deleteItemAsync(DEVICE_TOKEN_KEY);
    } catch {
      // Nothing else to clean up; the server already rejected the token.
    }
    setPhase({ name: 'pairing' });
  }, []);

  if (phase.name === 'boot') {
    return (
      <View style={styles.boot}>
        <StatusBar style="light" />
        <BrandMark size={72} />
        <Text style={styles.bootName}>CineLink</Text>
      </View>
    );
  }

  if (phase.name === 'pairing') {
    return (
      <>
        <StatusBar style="light" />
        <TvPairScreen onPaired={handlePaired} />
      </>
    );
  }

  return (
    <>
      <StatusBar style="light" hidden />
      <TvPlayerScreen deviceToken={phase.deviceToken} onUnpaired={handleUnpaired} />
    </>
  );
}

const styles = StyleSheet.create({
  boot: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bootName: {
    color: colors.text,
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: 0.4,
    marginTop: 16,
  },
});
