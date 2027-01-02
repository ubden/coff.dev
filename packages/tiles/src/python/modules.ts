/** What `from microbit import *` and the like bring along. Undefined: nobody here knows the module. */

const MODULES: Readonly<Record<string, ReadonlySet<string>>> = {
  microbit: new Set(
    `display Image button_a button_b accelerometer compass microphone speaker audio Sound SoundEvent sleep running_time temperature
    reset panic run_every scale set_volume i2c spi uart ws2812_write pin_logo pin_speaker ${Array.from({ length: 21 }, (_, n) => `pin${n}`).join(' ')}`.split(/\s+/),
  ),
  math: new Set('pi e tau inf nan sqrt pow exp log log10 log2 sin cos tan asin acos atan atan2 sinh cosh tanh fabs floor ceil trunc fmod modf frexp ldexp copysign radians degrees isfinite isinf isnan'.split(' ')),
  time: new Set('sleep sleep_ms sleep_us ticks_ms ticks_us ticks_cpu ticks_add ticks_diff time time_ns localtime gmtime mktime'.split(' ')),
  random: new Set('random randint randrange uniform choice getrandbits seed shuffle sample choices'.split(' ')),
  machine: new Set('Pin PWM ADC ADCBlock DAC TouchPad I2C SoftI2C I2S SPI SoftSPI UART Timer RTC WDT SDCard Signal freq reset soft_reset reset_cause unique_id idle sleep lightsleep deepsleep disable_irq enable_irq time_pulse_us bitstream mem8 mem16 mem32'.split(' ')),
  gpiozero: new Set('LED PWMLED RGBLED LEDBoard LEDBarGraph TrafficLights Buzzer TonalBuzzer Motor PhaseEnableMotor Servo AngularServo Robot OutputDevice DigitalOutputDevice PWMOutputDevice Button MotionSensor LineSensor LightSensor DistanceSensor RotaryEncoder InputDevice DigitalInputDevice MCP3002 MCP3004 MCP3008 CPUTemperature TimeOfDay'.split(' ')),
};

export const broughtBy = (lib: string, name: string): boolean | undefined => (Object.hasOwn(MODULES, lib) ? MODULES[lib]!.has(name) : undefined);
