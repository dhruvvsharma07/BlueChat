1. **System Overview**

BlueChat is an offline messaging platform for disasters and remote areas. Phones talk directly to nearby phones, so people can chat and send calls for help when there is no mobile network. Every user is verified, every message carries proof of who sent it, and abusive or explicit content can be reported and traced to a real person. When any phone in the group reaches the internet, it passes on messages and calls for help for everyone else. Authorities use an admin console to verify users, review reports and see where help is needed, but they never read private message content.It can be used on a daily basis when there is internet lag, network shortages, or high load on the Wi-Fi.

**2. Major Modules and Responsibilities**

1.  Identity and Verification handles registration with a phone number, confirms who the user is, and gives each user a signed identity that other phones can check. It also decides the user's level, such as ordinary user or verified official, and records when access is withdrawn.
2.  Nearby Messaging sends and receives messages between phones that are close to each other. It passes messages on from phone to phone, keeps messages for people who are not in range yet, and keeps the nearby room and private chats.
3.  Message Protection signs every outgoing message so the sender cannot deny it, checks the signature and identity of every incoming message, and keeps private messages readable only by the person they are sent to.
4.  SOS and Alerts handles calls for help with location, safe or injured status updates, and official alerts that only verified officials can send. It makes sure calls for help are passed on first.
5.  Content Safety checks photos on the phone before they are shown and keeps explicit photos hidden until the person chooses to view them.
6.  Gateway and Sync works whenever a phone has any internet. It uploads waiting messages and calls for help, collects messages meant for people who are far away, and brings back the latest withdrawn identities and official alerts to share with nearby phones.
7.  Audit and Reporting keeps a tamper-evident record of who sent what to whom and when, without the message content. It also takes reports of misuse and lets a reporter reveal only the one message they are reporting.
8.  Admin Console is the website for authorities. It shows calls for help on a map, lets staff verify users, withdraw access, review reports and see the audit record.

**3. Module Interactions**

Identity and Verification -> Message Protection: the user's signed identity is used to sign outgoing messages and to check incoming ones. Without it, the system cannot tell who sent a message.
Message Protection -> Nearby Messaging: only messages that pass the identity and signature check are accepted and passed on to other phones.
Nearby Messaging -> SOS and Alerts: calls for help and alerts travel through the same nearby network, but are given priority over ordinary chat.
Content Safety -> Nearby Messaging: photos received from other phones are checked before they are displayed, so explicit photos stay hidden by default.
Nearby Messaging -> Gateway and Sync: messages waiting to leave the area are handed to Gateway and Sync, which uploads them as soon as the phone has internet.
Gateway and Sync -> Audit and Reporting: every message that reaches the server is recorded as who, to whom, when and what kind, without its content.
Gateway and Sync -> Identity and Verification: the latest list of withdrawn identities comes back to the phone so other phones stop trusting those users.
Audit and Reporting -> Admin Console: reports, calls for help and the audit record are shown to authorised staff.
Admin Console -> Identity and Verification: staff can verify an organisation's officials or withdraw a user's access.

**4. Simple HLD Flow**

User opens BlueChat -> Identity and Verification checks the user's signed identity -> the user writes a message -> Message Protection signs it -> Nearby Messaging passes it to phones in range -> receiving phones check the signature and identity -> Content Safety hides explicit photos -> a phone with internet runs Gateway and Sync and uploads the message -> Audit and Reporting records who, to whom and when -> the Admin Console shows calls for help and any reports to authorities.

**5. Key Design Decisions**

I kept Nearby Messaging and Gateway and Sync as different modules because the app has to work fully with no internet, and the internet is only an extra. Any phone with even a weak connection can then help everyone else without changing how nearby chat works.
Identity and Verification is separate from messaging because trust is the main thing that existing offline chat apps lack. Keeping it in one place means every other module asks the same question, who is this person, and gets the same answer.
Message Protection is its own module so that signing, checking and privacy are done the same way for chat, calls for help and alerts. Private messages are readable only by the receiver, and the server cannot read them.
Audit and Reporting keeps only who, to whom and when, never the content. This is the middle path between privacy and accountability: the authorities can trace misuse, but private conversations stay private. A reporter can reveal only the one message they report.
Content Safety runs on the phone, not on the server, so photos never have to be sent to anyone to be checked, and it works with no internet.
SOS and Alerts is separate because calls for help need priority, location and special handling, and alerts must only come from verified officials.

**6. Conclusion**

The HLD splits BlueChat into eight modules with one clear job each. Nearby Messaging keeps the system working without a network, Identity and Verification and Message Protection make it trustworthy, and Audit and Reporting with the Admin Console give authorities accountability without reading private messages. The connections are kept limited, so no module depends on every other module, and this structure can be used later for the architecture diagram and the low-level design.