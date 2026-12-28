import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { BrandMark, Button, Field, Screen } from '../components/ui';
import { authErrorMessage } from '../core/messages';
import { supabase } from '../core/supabase';
import { colors, radius } from '../core/theme';

type Mode = 'signIn' | 'signUp';

export function AuthScreen() {
  const [mode, setMode] = useState<Mode>('signIn');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
    setNotice(null);
  }

  async function submit() {
    if (!supabase || loading) return;
    const trimmedEmail = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(trimmedEmail)) {
      setError('Enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === 'signIn') {
        const { error: authError } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        });
        if (authError) throw authError;
      } else {
        const { data, error: authError } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
        });
        if (authError) throw authError;
        if (!data.session) {
          setNotice('Account created. Check your email for the confirmation link, then sign in.');
          setMode('signIn');
          setPassword('');
        }
      }
    } catch (err) {
      setError(authErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Screen>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.hero}>
            <BrandMark size={68} />
            <Text style={styles.title}>CineLink</Text>
            <Text style={styles.tagline}>
              Your phone is the remote.{'\n'}Your TV does the playing.
            </Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              {mode === 'signIn' ? 'Sign in' : 'Create your account'}
            </Text>

            <Field
              label="Email"
              value={email}
              onChangeText={setEmail}
              placeholder="you@example.com"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              autoComplete="email"
              textContentType="emailAddress"
              returnKeyType="next"
            />
            <Field
              label="Password"
              value={password}
              onChangeText={setPassword}
              placeholder={mode === 'signUp' ? 'At least 6 characters' : 'Your password'}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete={mode === 'signIn' ? 'current-password' : 'new-password'}
              textContentType={mode === 'signIn' ? 'password' : 'newPassword'}
              returnKeyType="done"
              onSubmitEditing={() => void submit()}
              containerStyle={styles.fieldGap}
            />

            {error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}
            {notice ? (
              <View style={styles.noticeBox}>
                <Text style={styles.noticeText}>{notice}</Text>
              </View>
            ) : null}

            <Button
              label={mode === 'signIn' ? 'Sign in' : 'Create account'}
              onPress={() => void submit()}
              loading={loading}
              style={styles.submit}
            />

            <Pressable
              accessibilityRole="button"
              onPress={() => switchMode(mode === 'signIn' ? 'signUp' : 'signIn')}
              style={styles.switchButton}
            >
              <Text style={styles.switchText}>
                {mode === 'signIn' ? 'New to CineLink? ' : 'Already have an account? '}
                <Text style={styles.switchLink}>
                  {mode === 'signIn' ? 'Create an account' : 'Sign in'}
                </Text>
              </Text>
            </Pressable>
          </View>

          <Text style={styles.footnote}>
            Sign in on your phone and pair your Android TV to start casting direct video links.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 32,
  },
  hero: {
    alignItems: 'center',
    marginBottom: 28,
  },
  title: {
    color: colors.text,
    fontSize: 34,
    fontWeight: '800',
    letterSpacing: 0.3,
    marginTop: 14,
  },
  tagline: {
    color: colors.muted,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginTop: 8,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.borderSoft,
    padding: 20,
  },
  cardTitle: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 16,
  },
  fieldGap: {
    marginTop: 14,
  },
  errorBox: {
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 14,
  },
  errorText: {
    color: colors.danger,
    fontSize: 14,
    lineHeight: 20,
  },
  noticeBox: {
    backgroundColor: colors.successSoft,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 14,
  },
  noticeText: {
    color: colors.success,
    fontSize: 14,
    lineHeight: 20,
  },
  submit: {
    marginTop: 18,
  },
  switchButton: {
    alignItems: 'center',
    paddingVertical: 12,
    marginTop: 6,
  },
  switchText: {
    color: colors.muted,
    fontSize: 14,
  },
  switchLink: {
    color: colors.accent,
    fontWeight: '700',
  },
  footnote: {
    color: colors.subtle,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    marginTop: 22,
    paddingHorizontal: 12,
  },
});
