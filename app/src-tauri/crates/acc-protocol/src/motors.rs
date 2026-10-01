//! Port of `Core/Motors/{MotorStatePatch,MotorStateMerger}.cs` and the pure raw↔angle half of
//! `Core/Models/MotorState.cs`.
//!
//! The WinUI type is an `ObservableObject` bound straight to the grid; here it is plain data and
//! the merge works on a `Vec`, which is what `ObservableCollection` degenerates to once the
//! change notifications move to the frontend.

use crate::wire::round_half_even;

/// Partial update for one motor. Only `Some` fields are applied.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct MotorStatePatch {
    /// Motor id — the merge key, never optional.
    pub id: i32,
    /// Motor group.
    pub group_id: Option<i32>,
    /// Id within the group.
    pub sub_id: Option<i32>,
    /// `MotorStatePatch.Type`, renamed because `type` is a Rust keyword.
    pub motor_type: Option<String>,
    /// Firmware status name, e.g. `"Normal"`.
    pub status: Option<String>,
    /// Raw position.
    pub position: Option<f64>,
    /// Velocity in device units (already divided by 100).
    pub velocity: Option<f64>,
    /// Lower angle bound, degrees.
    pub min_angle: Option<f64>,
    /// Upper angle bound, degrees.
    pub max_angle: Option<f64>,
    /// Raw value mapped to [`MotorStatePatch::min_angle`].
    pub min_raw: Option<f64>,
    /// Raw value mapped to [`MotorStatePatch::max_angle`].
    pub max_raw: Option<f64>,
}

/// Full motor state held by the app.
#[derive(Debug, Clone, PartialEq)]
pub struct MotorState {
    /// Motor id.
    pub id: i32,
    /// Motor group.
    pub group_id: i32,
    /// Id within the group.
    pub sub_id: i32,
    /// `MotorState.Type`, renamed because `type` is a Rust keyword.
    pub motor_type: String,
    /// Firmware status name.
    pub status: String,
    /// Raw position.
    pub position: f64,
    /// Velocity in device units.
    pub velocity: f64,
    /// Lower angle bound, degrees.
    pub min_angle: f64,
    /// Upper angle bound, degrees.
    pub max_angle: f64,
    /// Raw value mapped to [`MotorState::min_angle`].
    pub min_raw: f64,
    /// Raw value mapped to [`MotorState::max_angle`].
    pub max_raw: f64,
}

impl Default for MotorState {
    /// The WinUI field initialisers, including `maxRaw = 180` — which reads like a copy of
    /// `maxAngle` rather than a real raw ceiling, but a freshly added motor inherits it until
    /// GET_MOTORS overwrites both, so changing it here would change behaviour.
    fn default() -> Self {
        Self {
            id: 0,
            group_id: 0,
            sub_id: 0,
            motor_type: "Null".to_owned(),
            status: "Normal".to_owned(),
            position: 0.0,
            velocity: 0.0,
            min_angle: 0.0,
            max_angle: 180.0,
            min_raw: 0.0,
            max_raw: 180.0,
        }
    }
}

impl MotorState {
    /// `IsError` — anything other than the firmware's `"Normal"`.
    pub fn is_error(&self) -> bool {
        self.status != "Normal"
    }

    /// `DisplayId` — `"{group}-{sub}"`.
    pub fn display_id(&self) -> String {
        format!("{}-{}", self.group_id, self.sub_id)
    }

    /// `AnglePosition` getter.
    pub fn angle_position(&self) -> f64 {
        self.raw_to_angle(self.position)
    }

    /// `AnglePosition` setter — writes the mapped raw value back into `position`.
    pub fn set_angle_position(&mut self, angle: f64) {
        self.position = self.angle_to_raw(angle);
    }

    /// `ConvertRawToAngle`. Without a usable range the raw value passes through unchanged.
    pub fn raw_to_angle(&self, raw_value: f64) -> f64 {
        if !self.has_valid_range() {
            return raw_value;
        }

        let ratio = (raw_value - self.min_raw) / (self.max_raw - self.min_raw);
        let angle = self.min_angle + ratio * (self.max_angle - self.min_angle);
        clamp_range(angle, self.min_angle, self.max_angle)
    }

    /// `ConvertAngleToRaw`. Without a usable range the angle passes through unchanged.
    pub fn angle_to_raw(&self, angle_value: f64) -> f64 {
        if !self.has_valid_range() {
            return angle_value;
        }

        let clamped_angle = clamp_range(angle_value, self.min_angle, self.max_angle);
        let ratio = (clamped_angle - self.min_angle) / (self.max_angle - self.min_angle);
        let raw_value = self.min_raw + ratio * (self.max_raw - self.min_raw);
        clamp_range(raw_value, self.min_raw, self.max_raw)
    }

    /// `PositionDisplay` — `"120.0°(2048)"`.
    pub fn position_display(&self) -> String {
        let angle = format_one_decimal(self.angle_position());
        let raw = format_raw_value(self.position);
        format!("{angle}\u{00B0}({raw})")
    }

    /// `HasValidRange`. C# compares against `double.Epsilon` (the smallest positive subnormal,
    /// not Rust's `f64::EPSILON`), which is the same test as "strictly greater than zero".
    fn has_valid_range(&self) -> bool {
        (self.max_angle - self.min_angle).abs() > 0.0 && (self.max_raw - self.min_raw).abs() > 0.0
    }
}

/// `MotorStateMerger.Apply` — patch a matching motor, append one when it is new.
pub fn apply_patches(target: &mut Vec<MotorState>, patches: &[MotorStatePatch]) {
    for patch in patches {
        // Resolved in its own statement so the search borrow ends before the push below; an
        // `if let` would hold it across the else branch on edition 2021.
        let existing = target.iter().position(|motor| motor.id == patch.id);
        let index = match existing {
            Some(found) => found,
            None => {
                target.push(MotorState {
                    id: patch.id,
                    ..MotorState::default()
                });
                target.len() - 1
            }
        };

        let motor = &mut target[index];
        if let Some(value) = patch.group_id {
            motor.group_id = value;
        }
        if let Some(value) = patch.sub_id {
            motor.sub_id = value;
        }
        if let Some(value) = &patch.motor_type {
            motor.motor_type = value.clone();
        }
        if let Some(value) = &patch.status {
            motor.status = value.clone();
        }
        if let Some(value) = patch.position {
            motor.position = value;
        }
        if let Some(value) = patch.velocity {
            motor.velocity = value;
        }
        if let Some(value) = patch.min_angle {
            motor.min_angle = value;
        }
        if let Some(value) = patch.max_angle {
            motor.max_angle = value;
        }
        if let Some(value) = patch.min_raw {
            motor.min_raw = value;
        }
        if let Some(value) = patch.max_raw {
            motor.max_raw = value;
        }
    }
}

/// `MotorState.Clamp` — tolerates a reversed range by swapping the bounds, which `f64::clamp`
/// would panic on.
fn clamp_range(value: f64, minimum: f64, maximum: f64) -> f64 {
    let (low, high) = if minimum > maximum {
        (maximum, minimum)
    } else {
        (minimum, maximum)
    };
    value.clamp(low, high)
}

/// .NET's `"0.0"` custom format: one decimal, midpoints away from zero. Rust's `{:.1}` rounds
/// to even, so `1.25` would render as `1.2` instead of `1.3`.
fn format_one_decimal(value: f64) -> String {
    let scaled = value * 10.0;
    let rounded = (if scaled >= 0.0 {
        (scaled + 0.5).floor()
    } else {
        (scaled - 0.5).ceil()
    }) / 10.0;
    format!("{rounded:.1}")
}

/// `MotorState.FormatRawValue` — integral raws print without a decimal point.
fn format_raw_value(raw_value: f64) -> String {
    let rounded = round_half_even(raw_value);
    if (raw_value - rounded).abs() < 0.0001 {
        format!("{rounded:.0}")
    } else {
        format_one_decimal(raw_value)
    }
}
