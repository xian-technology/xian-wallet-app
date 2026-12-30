import type { BiometricStatus } from "./biometrics";

export async function getBiometricStatus(): Promise<BiometricStatus> {
  return {
    available: false,
    enrolled: false,
    label: "Biometric",
    reason: "Use your wallet password on this computer."
  };
}
