import { useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import type { Session } from '@supabase/supabase-js';
import { BrandMark, LoadingView, Screen } from './src/components/ui';
import { config } from './src/core/config';
import { supabase } from './src/core/supabase';
import { colors, radius } from './src/core/theme';
import { AuthScreen } from './src/mobile/AuthScreen';
import { PhoneApp } from './src/mobile/PhoneApp';
import { TvApp } from './src/tv/TvApp';

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      {!config.isConfigured ? <SetupScreen /> : Platform.isTV ? <TvApp /> : <PhoneRoot />}
    </SafeAreaProvider>
  );
}

function PhoneRoot() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (active) setSession(data.session);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
    });
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  if (session === undefined) return <LoadingView label="Starting CineLink…" />;
  if (!session) return <AuthScreen />;

  const handleSessionExpired = () => {
    void supabase?.auth.signOut({ scope: 'local' });
  };

  return <PhoneApp key={session.user.id} session={session} onSessionExpired={handleSessionExpired} />;
}

function SetupScreen() {
  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.setupContent}>
        <BrandMark size={64} />
        <Text style={styles.setupTitle}>Finish setting up CineLink</Text>
        <Text style={styles.setupBody}>
          This build is missing its public configuration. Add the variables below to{' '}
          <Text style={styles.inlineCode}>apps/app/.env</Text> (or the EAS build environment), then rebuild
          the app.
        </Text>
        <View style={styles.setupCard}>
          {config.missing.map((name) => (
            <Text key={name} style={styles.setupVar}>
              {name}
            </Text>
          ))}
        </View>
        <Text style={styles.setupHint}>See apps/app/.env.example for the expected values.</Text>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  setupContent: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
  },
  setupTitle: {
    color: colors.text,
    fontSize: 24,
    fontWeight: '800',
    textAlign: 'center',
    marginTop: 18,
  },
  setupBody: {
    color: colors.muted,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginTop: 10,
  },
  inlineCode: {
    color: colors.text,
    fontWeight: '700',
  },
  setupCard: {
    alignSelf: 'stretch',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: 16,
    marginTop: 18,
    gap: 8,
  },
  setupVar: {
    color: colors.warning,
    fontSize: 14,
    fontWeight: '700',
  },
  setupHint: {
    color: colors.subtle,
    fontSize: 13,
    marginTop: 14,
    textAlign: 'center',
  },
});
