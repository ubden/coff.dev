class Counter { public: static int total; static const int MAX = 3; int own[MAX]; enum State { IDLE, BUSY }; State s = BUSY; Counter() { total++; own[0] = (int)MAX; } static int twice(int v) { return v * 2 + MAX; } static void reset(); int all() { return total + twice(1); } };
int Counter::total = 5; void Counter::reset() { total = 0; } Counter a, b;
void setup() { Serial.begin(9600); Serial.println(Counter::total); Serial.println(a.all()); Serial.println((int)Counter::MAX); Serial.println(Counter::twice(4)); Counter::reset(); Counter c; Serial.println(c.total); Serial.println(c.own[0]); Serial.println(c.s == Counter::BUSY); Serial.println(sizeof(c.own) / sizeof(int)); }
void loop() { Counter tmp; Serial.println(Counter::total); }
