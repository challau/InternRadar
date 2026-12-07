import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyEarlyCareerRole, scoreRoleMatch } from '../shared/early-career.js';

test('classifyEarlyCareerRole accepts genuine internships and fresher roles only', () => {
  assert.equal(classifyEarlyCareerRole({ title: 'Software Engineering Intern' }), 'internship');
  assert.equal(classifyEarlyCareerRole({ title: 'Data Analyst, Intern' }), 'internship');
  assert.equal(classifyEarlyCareerRole({ title: 'Product Manager Intern' }), 'internship');
  assert.equal(classifyEarlyCareerRole({ title: 'Backend Co-op' }), 'internship');
  assert.equal(classifyEarlyCareerRole({ title: 'Software Engineer, New Grad' }), 'fresher');
  assert.equal(classifyEarlyCareerRole({ title: 'Graduate Trainee Engineer' }), 'fresher');
  assert.equal(classifyEarlyCareerRole({ title: 'Junior Frontend Developer' }), 'fresher');
  assert.equal(classifyEarlyCareerRole({ title: 'Entry-Level Cloud Engineer' }), 'fresher');
  assert.equal(classifyEarlyCareerRole({ title: 'Software Engineer I' }), 'fresher');
  assert.equal(
    classifyEarlyCareerRole({
      title: 'Operations Associate',
      description: 'Ideal for freshers with 0-1 years of experience.',
      experience_min_years: 0,
      experience_max_years: 1,
    }),
    'fresher',
  );
});

test('classifyEarlyCareerRole rejects senior, manager, recruiter, and 2+/3+ year roles', () => {
  assert.equal(classifyEarlyCareerRole({ title: 'Senior Software Engineer' }), null);
  assert.equal(classifyEarlyCareerRole({ title: 'Staff Software Engineer' }), null);
  assert.equal(classifyEarlyCareerRole({ title: 'Internship Program Manager' }), null);
  assert.equal(classifyEarlyCareerRole({ title: 'Campus Recruiter' }), null);
  assert.equal(classifyEarlyCareerRole({ title: 'Software Engineer II' }), null);
  assert.equal(
    classifyEarlyCareerRole({
      title: 'Administrative Coordinator',
      experience_level: 'entry',
      experience_min_years: 1,
      experience_max_years: null,
      description: 'Requires 1+ years of administrative experience.',
    }),
    null,
  );
  assert.equal(
    classifyEarlyCareerRole({
      title: 'Associate Forward Deployed Engineer',
      experience_level: 'mid',
      experience_min_years: 2,
      experience_max_years: null,
      description: 'Requires 2+ years of experience.',
    }),
    null,
  );
  assert.equal(
    classifyEarlyCareerRole({
      title: 'Software Engineer',
      description: 'Minimum of 3+ years experience required.',
      experience_min_years: 3,
    }),
    null,
  );
  assert.equal(
    classifyEarlyCareerRole({
      title: 'AI Engineer - Forward Deployed Engineering',
      description: 'It is not intended for internship, new graduate, or entry-level applicants.',
    }),
    null,
  );
  assert.equal(
    classifyEarlyCareerRole({
      title: 'Associate - Growth Marketing',
      description: '0-3 years of marketing experience.',
      experience_min_years: 0,
      experience_max_years: 3,
    }),
    null,
  );
});

test('scoreRoleMatch expands common developer search synonyms', () => {
  const role = {
    title: 'Software Engineer Intern',
    companyName: 'Figma',
    location: 'San Francisco, United States',
    roleType: 'internship',
    category: 'software_engineering',
    description: 'Build collaborative design tools with TypeScript.',
  };
  assert.ok(scoreRoleMatch(role, 'sde intern') > 0);
  assert.ok(scoreRoleMatch(role, 'figma') > 0);
  assert.ok(scoreRoleMatch(role, 'typescript') > 0);
  assert.equal(scoreRoleMatch(role, 'ios swiftui'), 0);
});
