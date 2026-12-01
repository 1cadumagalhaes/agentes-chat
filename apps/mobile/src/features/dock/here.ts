import { liquidHere } from "@/ui/Glass";

/**
 * Where the bar at the tabs' foot (`Dock`) stands in the system tab bar's place: where the system has Liquid Glass
 * (iOS 26 on), the glass it is drawn in. Everywhere else the system's own bar stays, each platform's model:
 * Material's navigation bar on Android, UIKit's tab bar before iOS 26.
 */
export const DOCK_HERE = liquidHere;
