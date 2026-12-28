import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { pairCodeSchema } from '@cinelink/protocol';
import { Button, Card, Field, Screen } from '../components/ui';
import { claimPairing } from '../core/api';
import { errorMessage } from '../core/format';
import { extractPairCode } from '../core/pairing';
import { colors, radius } from '../core/theme';

interface PairScreenProps {
  initialCode?: string;
  onBack: () => void;
  onPaired: (device: { id: string; name: string }) => void;
}

export function PairScreen({ initialCode, onBack, onPaired }: PairScreenProps) {
  const insets = useSafeAreaInsets();
  const [code, setCode] = useState(initialCode ?? '');
  const [scanning, setScanning] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const handledRef = useRef(false);

  async function claim(rawCode: string) {
    const parsed = pairCodeSchema.safeParse(rawCode);
    if (!parsed.success) {
      setError('Enter the 6-character code shown on your TV.');
      return;
    }
    if (claiming) return;
    setClaiming(true);
    setError(null);
    try {
      const device = await claimPairing(parsed.data);
      onPaired(device);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setClaiming(false);
    }
  }

  function openScanner() {
    handledRef.current = false;
    setError(null);
    setScanning(true);
  }

  if (scanning && permission?.granted) {
    return (
      <View style={styles.scannerRoot}>
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => {
            if (handledRef.current) return;
            const found = extractPairCode(data);
            if (!found) return;
            handledRef.current = true;
            setScanning(false);
            setCode(found);
            void claim(found);
          }}
        />
        <View style={[styles.scannerOverlay, { paddingTop: insets.top + 14, paddingBottom: insets.bottom + 40 }]}>
          <View style={styles.scannerTop}>
            <Text style={styles.scannerTitle}>Scan the QR code on your TV</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => setScanning(false)}
              style={styles.scannerClose}
            >
              <Text style={styles.scannerCloseText}>Cancel</Text>
            </Pressable>
          </View>
          <View style={styles.scannerFrame} pointerEvents="none" />
          <Text style={styles.scannerHint}>Point your camera at the code shown on the TV screen</Text>
        </View>
      </View>
    );
  }

  if (scanning) {
    return (
      <Screen>
        <View style={styles.content}>
          <Text style={styles.heading}>Scan QR code</Text>
          <Card style={styles.card}>
            {permission === null ? (
              <Text style={styles.body}>Opening camera…</Text>
            ) : (
              <>
                <Text style={styles.body}>
                  CineLink needs camera access to scan the pairing QR code shown on your TV. The camera is
                  only used while you are on this screen.
                </Text>
                <Button
                  label="Allow camera"
                  onPress={() => void requestPermission()}
                  style={styles.cardButton}
                />
              </>
            )}
            <Button
              label="Enter the code instead"
              variant="secondary"
              onPress={() => setScanning(false)}
              style={styles.cardButton}
            />
          </Card>
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <View style={styles.content}>
        <Pressable accessibilityRole="button" onPress={onBack} hitSlop={12} style={styles.backButton}>
          <Text style={styles.backText}>‹ Back</Text>
        </Pressable>

        <Text style={styles.heading}>Pair a TV</Text>
        <Text style={styles.body}>
          Open CineLink on your Android TV. It shows a 6-character code and a QR code on the TV screen.
        </Text>

        <Card style={styles.card}>
          <Field
            label="Pairing code"
            value={code}
            onChangeText={(text) => setCode(text.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
            placeholder="ABC123"
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            maxLength={6}
            style={styles.codeInput}
            containerStyle={styles.codeField}
            onSubmitEditing={() => void claim(code)}
            returnKeyType="go"
          />

          {error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <Button
            label="Pair TV"
            onPress={() => void claim(code)}
            disabled={code.length !== 6}
            loading={claiming}
            style={styles.cardButton}
          />
          <Button
            label="Scan QR code instead"
            variant="secondary"
            onPress={openScanner}
            disabled={claiming}
            style={styles.cardButton}
          />
        </Card>

        <Text style={styles.hint}>
          The code expires 5 minutes after the TV shows it. If it expires, a fresh code appears on the TV
          automatically.
        </Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 28,
  },
  backButton: {
    alignSelf: 'flex-start',
    paddingVertical: 4,
    marginBottom: 8,
  },
  backText: {
    color: colors.accent,
    fontSize: 16,
    fontWeight: '600',
  },
  heading: {
    color: colors.text,
    fontSize: 28,
    fontWeight: '800',
  },
  body: {
    color: colors.muted,
    fontSize: 15,
    lineHeight: 22,
    marginTop: 8,
  },
  card: {
    marginTop: 18,
    padding: 18,
  },
  cardButton: {
    marginTop: 12,
  },
  codeField: {
    marginBottom: 2,
  },
  codeInput: {
    textAlign: 'center',
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: 8,
    paddingVertical: 14,
  },
  errorBox: {
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 12,
  },
  errorText: {
    color: colors.danger,
    fontSize: 14,
    lineHeight: 20,
  },
  hint: {
    color: colors.subtle,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 16,
    paddingHorizontal: 4,
  },
  scannerRoot: {
    flex: 1,
    backgroundColor: colors.black,
  },
  scannerOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  scannerTop: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    gap: 12,
  },
  scannerTitle: {
    flex: 1,
    color: colors.white,
    fontSize: 17,
    fontWeight: '700',
    textShadowColor: colors.black,
    textShadowRadius: 6,
  },
  scannerClose: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(5, 8, 13, 0.7)',
  },
  scannerCloseText: {
    color: colors.white,
    fontSize: 15,
    fontWeight: '600',
  },
  scannerFrame: {
    width: 240,
    height: 240,
    borderRadius: 24,
    borderWidth: 3,
    borderColor: colors.white,
  },
  scannerHint: {
    color: colors.white,
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
    paddingHorizontal: 32,
    textShadowColor: colors.black,
    textShadowRadius: 6,
  },
});
