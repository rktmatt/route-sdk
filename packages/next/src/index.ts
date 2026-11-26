import { RouteSdkProvider as ReactRouteSdkProvider, type RouteSdkProviderProps } from "@route-sdk/react"
import { useRouter } from "next/navigation"
import { createElement, type ReactNode } from "react"

export {
  useCapability,
  useHandoffDraft,
  useRouteAgent,
  useRouteEvent,
  useRouteRuntime,
  useSurface,
  type RouteSdkProviderProps,
  type UseCapability,
  type UseCapabilityOptions,
} from "@route-sdk/react"

/**
 * `<RouteSdkProvider>` wired to the App Router: page surfaces open with a client-side navigation.
 * Render it in the root layout, around `children`.
 */
export function RouteSdkProvider(props: RouteSdkProviderProps): ReactNode {
  const router = useRouter()
  return createElement(ReactRouteSdkProvider, { navigate: (href: string) => router.push(href), ...props })
}
