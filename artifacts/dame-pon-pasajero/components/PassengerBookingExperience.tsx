import type { ReactNode } from 'react';
import { Feather } from '@expo/vector-icons';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import BottomSheet, {
  BottomSheetFooter,
  BottomSheetScrollView,
  type BottomSheetFooterProps,
} from '@gorhom/bottom-sheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BrandMark } from '@workspace/dame-pon-shared/components/BrandMark';
import { KeyboardAwareScrollViewCompat } from '@workspace/dame-pon-shared/components/KeyboardAwareScrollViewCompat';
import { useColors } from '@workspace/dame-pon-shared/hooks/useColors';
import type { PassengerBookingStage } from '@workspace/dame-pon-shared/lib/passengerBooking';

export interface PassengerBookingExperienceProps {
  stage: PassengerBookingStage;
  map?: ReactNode;
  originField?: ReactNode;
  destinationField?: ReactNode;
  routeSummary?: ReactNode;
  rideAvailability?: ReactNode;
  fareSummary?: ReactNode;
  paymentSummary?: ReactNode;
  pageInformation?: ReactNode;
  originComplete: boolean;
  destinationComplete: boolean;
  routeComplete: boolean;
  canStart: boolean;
  canNext: boolean;
  canConfirm: boolean;
  loading: boolean;
  error?: string | null;
  onBack: () => void;
  onStart: () => void;
  onNext: () => void;
  onConfirm: () => void;
  onSignOut: () => void;
}

const STAGES: PassengerBookingStage[] = ['home', 'plan', 'route', 'rides', 'payment'];
const STEP_LABELS = ['Inicio', 'Planifica', 'Ruta', 'Viaje', 'Pago'];
const MAP_SNAP_POINTS = ['39%', '86%'];
const TITLES: Record<PassengerBookingStage, string> = {
  home: '¿A dónde vas?',
  plan: 'Planifica tu viaje',
  route: 'Confirma tu recorrido',
  rides: 'Elige un viaje',
  payment: 'Información de pago',
};
const SUBTITLES: Record<PassengerBookingStage, string> = {
  home: 'Prepara tu solicitud con direcciones concretas.',
  plan: 'Elige origen y destino. Puedes editarlos antes de solicitar.',
  route: 'Revisa la ruta por carretera y confirma el punto de recogida.',
  rides: 'Solo mostraremos opciones que el servicio pueda verificar.',
  payment: 'No se procesa ningún pago dentro de la aplicación.',
};

export function PassengerBookingExperience({
  stage,
  map,
  originField,
  destinationField,
  routeSummary,
  rideAvailability,
  fareSummary,
  paymentSummary,
  pageInformation,
  originComplete,
  destinationComplete,
  routeComplete,
  canStart,
  canNext,
  canConfirm,
  loading,
  error,
  onBack,
  onStart,
  onNext,
  onConfirm,
  onSignOut,
}: PassengerBookingExperienceProps) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const mapStage = stage === 'route' || stage === 'rides' || stage === 'payment';
  const activeIndex = STAGES.indexOf(stage);
  const actionDisabled = loading || (stage === 'home' ? !canStart : stage === 'payment' ? !canConfirm : !canNext);
  const actionLabel = stage === 'home'
    ? 'Planificar viaje'
    : stage === 'plan'
      ? 'Ver ruta'
      : stage === 'route'
        ? 'Elige un viaje'
        : stage === 'rides'
          ? 'Revisar pago'
          : 'Confirmar solicitud';
  const actionHandler = stage === 'home' ? onStart : stage === 'payment' ? onConfirm : onNext;

  const renderFooter = (footerProps: BottomSheetFooterProps) => (
    <BottomSheetFooter {...footerProps} bottomInset={insets.bottom}>
      <ActionFooter
        stage={stage}
        label={actionLabel}
        disabled={actionDisabled}
        loading={loading}
        onPress={actionHandler}
        hint={stage === 'payment'
          ? 'Solo se confirma con ruta, opción y cotización requerida válidas.'
          : 'Puedes volver y editar el origen o el destino.'}
      />
    </BottomSheetFooter>
  );

  if (mapStage) {
    return (
      <View style={[styles.screen, { backgroundColor: colors.background }]}>
        <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
          {map}
        </View>
        <View style={[styles.mapHeader, { top: insets.top + 8 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Volver al paso anterior"
            testID="passenger-booking-back"
            onPress={onBack}
            hitSlop={10}
            style={({ pressed }) => [
              styles.headerIcon,
              { backgroundColor: colors.card, borderColor: colors.border, opacity: pressed ? 0.72 : 1 },
            ]}
          >
            <Feather name="arrow-left" size={19} color={colors.foreground} />
          </Pressable>
          <BrandMark compact />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cerrar sesión"
            testID="passenger-booking-signout"
            onPress={onSignOut}
            hitSlop={8}
            style={({ pressed }) => [
              styles.headerIcon,
              { backgroundColor: colors.card, borderColor: colors.border, opacity: pressed ? 0.72 : 1 },
            ]}
          >
            <Feather name="log-out" size={17} color={colors.primary} />
          </Pressable>
        </View>
        <BottomSheet
          index={0}
          snapPoints={MAP_SNAP_POINTS}
          enableDynamicSizing={false}
          enablePanDownToClose={false}
          keyboardBehavior="interactive"
          backgroundStyle={{ backgroundColor: colors.background }}
          handleIndicatorStyle={{ backgroundColor: colors.mutedForeground, width: 42 }}
          footerComponent={renderFooter}
        >
          <BottomSheetScrollView
            contentContainerStyle={styles.sheetContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            <StepProgress stage={stage} activeIndex={activeIndex} />
            <View style={styles.titleBlock}>
              <Text style={[styles.title, { color: colors.foreground }]}>{TITLES[stage]}</Text>
              <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>{SUBTITLES[stage]}</Text>
            </View>
            {stage === 'route' ? (
              <>
                <Section title="RECORRIDO">
                  {routeSummary}
                </Section>
                <Section title="COTIZACIÓN">
                  {fareSummary}
                </Section>
              </>
            ) : null}
            {stage === 'rides' ? (
              <>
                <Section title="DISPONIBILIDAD">{rideAvailability}</Section>
                <Section title="COTIZACIÓN">{fareSummary}</Section>
              </>
            ) : null}
            {stage === 'payment' ? (
              <>
                <Section title="FORMA DE PAGO">{paymentSummary}</Section>
                <Section title="COTIZACIÓN">{fareSummary}</Section>
              </>
            ) : null}
            {pageInformation ? <View style={styles.informationBlock}>{pageInformation}</View> : null}
            {error ? <ErrorNotice message={error} /> : null}
            <View style={styles.footerSpacer} />
          </BottomSheetScrollView>
        </BottomSheet>
      </View>
    );
  }

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={[styles.formHeader, { paddingTop: insets.top + 8 }]}>
        {stage === 'home' ? (
          <BrandMark compact />
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Volver al paso anterior"
            testID="passenger-booking-back"
            onPress={onBack}
            hitSlop={10}
            style={({ pressed }) => [
              styles.headerIcon,
              { backgroundColor: colors.secondary, borderColor: colors.border, opacity: pressed ? 0.72 : 1 },
            ]}
          >
            <Feather name="arrow-left" size={19} color={colors.foreground} />
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cerrar sesión"
          testID="passenger-booking-signout"
          onPress={onSignOut}
          hitSlop={8}
          style={({ pressed }) => [
            styles.headerIcon,
            { backgroundColor: colors.secondary, borderColor: colors.border, opacity: pressed ? 0.72 : 1 },
          ]}
        >
          <Feather name="log-out" size={17} color={colors.primary} />
        </Pressable>
      </View>
      <StepProgress stage={stage} activeIndex={activeIndex} />
      <View style={styles.titleBlock}>
        <Text style={[styles.title, { color: colors.foreground }]}>{TITLES[stage]}</Text>
        <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>{SUBTITLES[stage]}</Text>
      </View>
      <KeyboardAwareScrollViewCompat
        style={styles.formScroll}
        contentContainerStyle={[styles.formContent, { paddingBottom: insets.bottom + 12 }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        bottomOffset={72}
      >
        {stage === 'home' ? (
          <View style={[styles.welcomePanel, { backgroundColor: colors.secondary }]}>
            <View style={[styles.welcomeMark, { backgroundColor: colors.primary }]} />
            <View style={styles.welcomeText}>
              <Text style={[styles.welcomeTitle, { color: colors.foreground }]}>
                Un punto de salida. Un destino.
              </Text>
              <Text style={[styles.welcomeCaption, { color: colors.mutedForeground }]}>
                Selecciona direcciones concretas y revisa la ruta antes de continuar.
              </Text>
            </View>
          </View>
        ) : (
          <>
            <View style={styles.locationStack}>
              <LocationSlot label="ORIGEN" complete={originComplete}>{originField}</LocationSlot>
              <View style={[styles.connector, { borderColor: colors.border }]} />
              <LocationSlot label="DESTINO" complete={destinationComplete}>{destinationField}</LocationSlot>
            </View>
            {pageInformation ? <View style={styles.informationBlock}>{pageInformation}</View> : null}
          </>
        )}
        {error ? <ErrorNotice message={error} /> : null}
      </KeyboardAwareScrollViewCompat>
      <ActionFooter
        stage={stage}
        label={actionLabel}
        disabled={actionDisabled}
        loading={loading}
        onPress={actionHandler}
        hint="Tus puntos se validan antes de solicitar. No se crea un viaje al escoger una sugerencia."
        bottomInset={insets.bottom}
      />
    </View>
  );
}

function StepProgress({ stage, activeIndex }: { stage: PassengerBookingStage; activeIndex: number }) {
  const colors = useColors();
  return (
    <View style={styles.progressBlock}>
      <View style={styles.progressCopy}>
        <Text style={[styles.progressEyebrow, { color: colors.mutedForeground }]}>TU VIAJE</Text>
        <Text style={[styles.progressCount, { color: colors.mutedForeground }]}>
          {activeIndex + 1} / {STAGES.length}
        </Text>
      </View>
      <View
        style={styles.progressTrack}
        accessibilityRole="progressbar"
        accessibilityLabel={`Paso ${activeIndex + 1} de ${STAGES.length}`}
        accessibilityValue={{ min: 1, max: STAGES.length, now: activeIndex + 1 }}
      >
        {STAGES.map((item, index) => (
          <View
            key={item}
            style={[styles.progressSegment, { backgroundColor: index <= activeIndex ? colors.primary : colors.border }]}
          />
        ))}
      </View>
      <View style={styles.stepLabels}>
        {STEP_LABELS.map((label, index) => (
          <Text
            key={label}
            numberOfLines={1}
            style={[styles.stepLabel, { color: index === activeIndex ? colors.foreground : colors.mutedForeground }]}
          >
            {label}
          </Text>
        ))}
      </View>
    </View>
  );
}

function LocationSlot({ label, complete, children }: { label: string; complete: boolean; children?: ReactNode }) {
  const colors = useColors();
  return (
    <View style={[styles.locationSlot, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={styles.locationSlotHeader}>
        <View style={styles.locationLabelGroup}>
          <View style={[styles.locationDot, { backgroundColor: complete ? colors.primary : colors.mutedForeground }]} />
          <Text style={[styles.slotLabel, { color: colors.mutedForeground }]}>{label}</Text>
        </View>
        <Text style={[styles.completionLabel, { color: complete ? colors.primary : colors.mutedForeground }]}>
          {complete ? 'Confirmado' : 'Pendiente'}
        </Text>
      </View>
      {children}
    </View>
  );
}

function Section({ title, children }: { title: string; children?: ReactNode }) {
  const colors = useColors();
  return (
    <View style={styles.section}>
      <Text style={[styles.sectionHeading, { color: colors.mutedForeground }]}>{title}</Text>
      {children}
    </View>
  );
}

function ErrorNotice({ message }: { message: string }) {
  const colors = useColors();
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[styles.errorNotice, { backgroundColor: colors.secondary, borderColor: colors.destructive }]}
    >
      <Feather name="alert-circle" size={17} color={colors.destructive} />
      <Text style={[styles.errorText, { color: colors.destructive }]}>{message}</Text>
    </View>
  );
}

function ActionFooter({
  stage,
  label,
  disabled,
  loading,
  onPress,
  hint,
  bottomInset = 0,
}: {
  stage: PassengerBookingStage;
  label: string;
  disabled: boolean;
  loading: boolean;
  onPress: () => void;
  hint: string;
  bottomInset?: number;
}) {
  const colors = useColors();
  return (
    <View
      style={[
        styles.footer,
        {
          backgroundColor: colors.background,
          borderTopColor: colors.border,
          paddingBottom: Math.max(bottomInset, 12) + 8,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={loading ? 'Procesando tu solicitud' : label}
        accessibilityState={{ disabled, busy: loading }}
        testID={`passenger-booking-${stage === 'home' ? 'start' : stage === 'payment' ? 'confirm' : 'next'}`}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => [
          styles.primaryButton,
          { backgroundColor: colors.primary, opacity: disabled ? 0.48 : pressed ? 0.82 : 1 },
        ]}
      >
        {loading ? (
          <ActivityIndicator size="small" color={colors.primaryForeground} />
        ) : (
          <>
            <Text style={[styles.primaryButtonLabel, { color: colors.primaryForeground }]}>{label}</Text>
            <Feather name={stage === 'payment' ? 'check' : 'arrow-right'} size={18} color={colors.primaryForeground} />
          </>
        )}
      </Pressable>
      <Text style={[styles.footerHint, { color: colors.mutedForeground }]}>{hint}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  mapHeader: {
    position: 'absolute',
    left: 20,
    right: 20,
    zIndex: 5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  formHeader: {
    minHeight: 58,
    paddingHorizontal: 20,
    paddingBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerIcon: {
    width: 42,
    height: 42,
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressBlock: { paddingHorizontal: 22, paddingTop: 4 },
  progressCopy: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  progressEyebrow: { fontFamily: 'Jakarta-Bold', fontSize: 9, letterSpacing: 1.8 },
  progressCount: { fontFamily: 'Jakarta-SemiBold', fontSize: 10 },
  progressTrack: { flexDirection: 'row', gap: 5, marginTop: 8 },
  progressSegment: { height: 3, flex: 1, borderRadius: 3 },
  stepLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  stepLabel: { fontFamily: 'Jakarta-Medium', fontSize: 9, width: '20%', textAlign: 'center' },
  titleBlock: { paddingHorizontal: 22, marginTop: 13 },
  title: { fontFamily: 'Jakarta-Bold', fontSize: 25, letterSpacing: -0.5 },
  subtitle: { fontFamily: 'Jakarta', fontSize: 12, lineHeight: 18, marginTop: 3 },
  sheetContent: { paddingHorizontal: 20, paddingTop: 4, gap: 14, paddingBottom: 12 },
  footerSpacer: { height: 95 },
  formScroll: { flex: 1, minHeight: 0 },
  formContent: { paddingHorizontal: 20, paddingTop: 18, gap: 17, flexGrow: 1 },
  welcomePanel: { borderRadius: 18, padding: 16, flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  welcomeMark: { width: 9, height: 34, borderRadius: 8, marginTop: 2 },
  welcomeText: { flex: 1, gap: 4 },
  welcomeTitle: { fontFamily: 'Jakarta-Bold', fontSize: 14 },
  welcomeCaption: { fontFamily: 'Jakarta', fontSize: 12, lineHeight: 18 },
  locationStack: { gap: 8 },
  locationSlot: { borderRadius: 18, borderWidth: 1, padding: 10, gap: 7 },
  locationSlotHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 3 },
  locationLabelGroup: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  locationDot: { width: 7, height: 7, borderRadius: 4 },
  slotLabel: { fontFamily: 'Jakarta-Bold', fontSize: 9, letterSpacing: 1.3 },
  completionLabel: { fontFamily: 'Jakarta-Medium', fontSize: 10 },
  connector: { height: 9, width: 1, borderLeftWidth: 1, borderStyle: 'dashed', marginLeft: 21 },
  section: { gap: 6 },
  sectionHeading: { fontFamily: 'Jakarta-Bold', fontSize: 9, letterSpacing: 1.4 },
  informationBlock: { paddingVertical: 4 },
  errorNotice: { borderWidth: 1, borderRadius: 14, padding: 12, flexDirection: 'row', alignItems: 'flex-start', gap: 9 },
  errorText: { flex: 1, fontFamily: 'Jakarta-Medium', fontSize: 12, lineHeight: 18 },
  footer: { paddingHorizontal: 20, paddingTop: 11, borderTopWidth: StyleSheet.hairlineWidth },
  primaryButton: { minHeight: 53, borderRadius: 17, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  primaryButtonLabel: { fontFamily: 'Jakarta-Bold', fontSize: 14 },
  footerHint: { fontFamily: 'Jakarta', fontSize: 10, textAlign: 'center', marginTop: 7 },
});
