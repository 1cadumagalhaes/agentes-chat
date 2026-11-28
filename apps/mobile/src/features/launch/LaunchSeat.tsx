import { type ComponentRef, type ReactNode, useEffect, useRef } from "react";
import { View } from "react-native";
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useRowDirectory } from "../chat/row-data";
import { agentLook } from "../shared/logic";
import { useLaunched } from "./launched";
import { holdSeat, rememberLaunchLook, seatShown, seatSide, seatX, seatY } from "./seat";

/**
 * Around the right hand's face on Conversas: where the launch's dive lands (`LaunchSplash`). Until the splash has left
 * it says how to measure the face (its place in the window), and it keeps the agent's look for the next launch, so
 * that one flies with it from its first frame. While the agent flying in lands on it, the face waits hidden
 * (`seatShown`): that agent is it.
 */
export function LaunchSeat({ agentId, children }: { agentId: string; children: ReactNode }) {
  const dir = useRowDirectory();
  const agent = dir.anyAgent(agentId);
  const look = agent ? agentLook(agent) : null;
  const lookKey = look ? JSON.stringify(look) : null;
  useEffect(() => {
    if (lookKey) rememberLaunchLook(JSON.parse(lookKey));
  }, [lookKey]);

  const ref = useRef<ComponentRef<typeof View>>(null);
  const launched = useLaunched();
  useEffect(() => {
    if (launched) return;
    holdSeat(() =>
      ref.current?.measureInWindow((x, y, width) => {
        if (!(width > 0)) return;
        seatX.set(x);
        seatY.set(y);
        seatSide.set(width);
      }),
    );
    return () => holdSeat(null);
  }, [launched]);

  const shown = useAnimatedStyle(() => ({ opacity: seatShown.get() }));
  return (
    <Animated.View style={shown}>
      <View ref={ref} collapsable={false}>
        {children}
      </View>
    </Animated.View>
  );
}
