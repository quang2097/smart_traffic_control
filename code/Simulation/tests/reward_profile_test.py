import copy
import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'runtime'))
from deployment_reward_profile import training_reward_profile


class RewardContractTests(unittest.TestCase):
    def profile(self, scale=6):
        return dict(reward_version='sum_max_wait_v3', max_wait_threshold_s=0,
                    max_wait_penalty_weight=1, max_wait_penalty_curve='squared_wait',
                    max_wait_scale_s=scale, delay_population='camera_visible_stopped_vehicles',
                    reward_discounting='continuous_rate_trace_v1', green_history_rule='since_last_green_start')

    def test_recorded_scales_are_preserved(self):
        for scale in (6, 10, 2.5):
            profile = self.profile(scale)
            self.assertEqual(training_reward_profile(profile), profile)

    def test_invalid_scales_remain_rejected(self):
        for scale in (0, -1, True, False, None, '6', float('nan'), float('inf')):
            with self.subTest(scale=scale), self.assertRaises(ValueError):
                training_reward_profile(self.profile(scale))

    def test_formula_and_population_are_not_relaxed(self):
        for key, value in dict(reward_version='unknown', max_wait_threshold_s=60,
                               max_wait_penalty_weight=True, max_wait_penalty_curve='linear',
                               delay_population='all_vehicles', reward_discounting='per_step',
                               green_history_rule='other').items():
            profile = copy.deepcopy(self.profile()); profile[key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                training_reward_profile(profile)

    def test_mean_profile_preserves_both_recorded_scales(self):
        profile = dict(reward_version='mean_max_wait_v2', max_wait_threshold_s=0,
                       max_wait_penalty_weight=1, max_wait_penalty_curve='squared_wait',
                       max_wait_scale_s=6, mean_wait_scale_s=8, mean_wait_penalty_weight=1,
                       mean_wait_population='active_vehicles_since_last_signal')
        self.assertEqual(training_reward_profile(profile), profile)


if __name__ == '__main__':
    unittest.main()
