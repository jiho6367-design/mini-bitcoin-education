"""Simultaneous classroom controls must resolve to one consistent candidate."""
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
import unittest

from test_team_classroom import Classroom, Clock, Command, LabError


class ClassroomConcurrencyTests(unittest.TestCase):
    def test_three_simultaneous_starts_and_retries_cannot_replace_the_winner(self):
        room = Classroom("첫째", 1, Clock(), team_mode=True, code="TEAM0123")
        people = dict(zip("ABC", (room.teacher, room.add("둘째"), room.add("셋째"))))
        for team, person in people.items():
            room.connected(person, 1)
            room.command(person, Command(room, person, "claim", {"team": team}))

        def concurrent_start(race_id):
            barrier = Barrier(len(people), timeout=10)

            def start(team):
                person = people[team]
                command = Command(room, person, "prepare", {"easyStart": True, "raceId": race_id, "singleNode": team})
                barrier.wait()
                try:
                    room.command(person, command)
                    return "started"
                except LabError as error:
                    return error.code

            with ThreadPoolExecutor(max_workers=len(people)) as pool:
                return dict(zip(people, pool.map(start, people)))

        result = concurrent_start(None)
        self.assertCountEqual(result.values(), ["started", "STALE_RACE", "STALE_RACE"])
        race = room.session.race
        self.assertEqual(result[race.single_node], "started")
        self.assertEqual(set(concurrent_start(race.id).values()), {"RACE_IN_PROGRESS"})
        self.assertIs(room.session.race, race)
        self.assertEqual({person.team for person in people.values()}, set("ABC"))
